#!/usr/bin/env node
// Revisa las migraciones SQL nuevas: operaciones destructivas sin aprobar y tablas nuevas sin RLS.
// Es análisis de texto con un lexer propio, no ejecuta SQL ni se conecta a ninguna base de datos.
//
// Uso: node check-migrations.mjs --base <ref> [--paths "a b"] [--marker texto]
//      [--require-rls auto|true|false] [--schemas "public"]
// Salida: 0 correcto, 1 hay problemas, 2 no se ha podido revisar.
import { execFileSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { parseArgs } from 'node:util';
import { error, lista, notice, warning } from './lib/actions.mjs';
import { allDeps, readPackage } from './lib/project.mjs';

const RUTAS = ['prisma/migrations', 'supabase/migrations', 'drizzle', 'migrations'];
const ES_REVERSION = /(^|[/.])down\.sql$/i;
const ID = String.raw`(?:"[^"]+"|[\p{L}\w$]+)`;
const REF = String.raw`${ID}(?:\s*\.\s*${ID})?`;
const re = (s) => new RegExp(s, 'iu');

const blanco = (s) => s.replace(/[^\n]/g, ' ');

// Devuelve el SQL sin comentarios ni literales, con la misma longitud para conservar las líneas.
// Con unwrap se conserva el texto de los literales, porque dentro de un DO puede ser SQL dinámico.
function lex(sql, unwrap = false) {
  const comments = [];
  const doBlocks = [];
  let out = '';
  let i = 0;
  const hasta = (fin) => (fin === -1 ? sql.length : fin);
  while (i < sql.length) {
    const resto = sql.slice(i, i + 2);
    if (resto === '--') {
      const fin = hasta(sql.indexOf('\n', i));
      comments.push(sql.slice(i, fin));
      out += blanco(sql.slice(i, fin));
      i = fin;
    } else if (resto === '/*') {
      let nivel = 1;
      let j = i + 2;
      while (j < sql.length && nivel > 0) {
        const par = sql.slice(j, j + 2);
        if (par === '/*') { nivel += 1; j += 2; } else if (par === '*/') { nivel -= 1; j += 2; } else j += 1;
      }
      comments.push(sql.slice(i, j));
      out += blanco(sql.slice(i, j));
      i = j;
    } else if (sql[i] === '"') {
      const fin = hasta(sql.indexOf('"', i + 1) + 1 || -1);
      out += sql.slice(i, fin);
      i = fin;
    } else if (sql[i] === "'") {
      const conEscape = /(^|[^\w])e$/i.test(sql.slice(Math.max(0, i - 2), i));
      let j = i + 1;
      while (j < sql.length) {
        if (conEscape && sql[j] === '\\') j += 2;
        else if (sql[j] === "'" && sql[j + 1] === "'") j += 2;
        else if (sql[j] === "'") break;
        else j += 1;
      }
      const cuerpo = sql.slice(i + 1, j);
      out += unwrap ? ` ${cuerpo} `.slice(0, Math.min(sql.length, j + 1) - i) : `'${blanco(cuerpo)}'`.slice(0, Math.min(sql.length, j + 1) - i);
      i = j + 1;
    } else {
      const tag = sql[i] === '$' && !/[\w$]/.test(sql[i - 1] ?? '') && sql.slice(i).match(/^\$(?:[\p{L}_][\p{L}\w]*)?\$/u)?.[0];
      if (!tag) { out += sql[i]; i += 1; continue; }
      const ini = i + tag.length;
      const fin = hasta(sql.indexOf(tag, ini));
      const cuerpo = sql.slice(ini, fin);
      const previo = out.slice(out.lastIndexOf(';') + 1);
      if (!unwrap && /^\s*do\b/i.test(previo)) doBlocks.push({ offset: ini, body: cuerpo });
      out += blanco(tag) + (unwrap ? cuerpo : blanco(cuerpo)) + blanco(sql.slice(fin, fin + tag.length));
      i = fin + tag.length;
    }
  }
  return { masked: out, comments, doBlocks };
}

function sentencias(masked, sql, offset, isDo) {
  const res = [];
  let pos = 0;
  for (const text of masked.split(';')) {
    const inicio = offset + pos + (text.length - text.trimStart().length);
    if (text.trim()) res.push({ text: text.trim(), isDo, line: sql.slice(0, inicio).split('\n').length });
    pos += text.length + 1;
  }
  return res;
}

export function parseSql(sql) {
  const { masked, comments, doBlocks } = lex(sql);
  const statements = sentencias(masked, sql, 0, false);
  for (const b of doBlocks) {
    const dentro = lex(b.body, true);
    comments.push(...dentro.comments);
    statements.push(...sentencias(dentro.masked, sql, b.offset, true));
  }
  return { statements, comments };
}

export const hasMarker = (parsed, marker) => Boolean(marker) && parsed.comments.some((c) => c.includes(marker));

// Un DELETE solo está acotado si el WHERE es suyo, no de una subconsulta ni de la consulta que lo envuelve.
function deleteSinWhere(text) {
  for (const m of text.matchAll(/\bdelete\s+from\b/gi)) {
    let nivel = 0;
    let propio = '';
    for (const c of text.slice(m.index + m[0].length)) {
      if (c === ')') nivel -= 1;
      if (nivel < 0) break;
      if (nivel === 0) propio += c;
      if (c === '(') nivel += 1;
    }
    if (!/\bwhere\b/i.test(propio)) return true;
  }
  return false;
}

const NO_COLUMNA = 'constraint|default|not|identity|expression|index|key|primary|foreign|check|partition|table';
const DROP_COLUMN = re(String.raw`\bdrop\s+(?:column\b|(?!(?:${NO_COLUMNA})\b)["\p{L}_])`);

export function findDestructive({ statements }) {
  const hits = [];
  for (const { text, isDo, line } of statements) {
    // Fuera de un DO la operación abre la sentencia; dentro puede ir tras IF, LOOP o EXECUTE.
    const empieza = (s) => re((isDo ? String.raw`\b` : '^') + s).test(text);
    const add = (rule) => hits.push({ rule, line });
    if (/^alter\s+publication\b/i.test(text)) continue;
    if (empieza(String.raw`drop\s+table\b`)) add('DROP TABLE');
    if (empieza(String.raw`drop\s+schema\b`)) add('DROP SCHEMA');
    if (empieza(String.raw`drop\s+database\b`)) add('DROP DATABASE');
    if (empieza(String.raw`truncate\b`) && !/^(grant|revoke|create\s+(or\s+replace\s+)?trigger)\b/i.test(text)) add('TRUNCATE');
    if (/\balter\s+table\b/i.test(text) && DROP_COLUMN.test(text)) add('DROP COLUMN');
    if (deleteSinWhere(text)) add('DELETE sin WHERE');
  }
  return hits;
}

function normalizar(ref) {
  const partes = [...ref.matchAll(new RegExp(ID, 'gu'))].map(([p]) => (p[0] === '"' ? p.slice(1, -1) : p.toLowerCase()));
  return partes.length === 2 ? partes : ['public', partes[0]];
}

const CREATE_TABLE = String.raw`create\s+(?:unlogged\s+)?table\s+(?:if\s+not\s+exists\s+)?(${REF})`;
const ALTER_RLS = re(String.raw`\balter\s+table\s+(?:if\s+exists\s+)?(?:only\s+)?(${REF})\s[\s\S]*?\b(enable|disable)\s+row\s+level\s+security\b`);
const POLICY = re(String.raw`\bcreate\s+policy\s+${ID}\s+on\s+(${REF})`);
const DROP_TABLE = re(String.raw`^drop\s+table\s+(?:if\s+exists\s+)?(${REF}(?:\s*,\s*${REF})*)`);

export function findRlsProblems(files, schemas) {
  const tablas = new Map();
  const activas = new Set();
  const politicas = new Set();
  const problemas = [];
  const clave = (ref) => normalizar(ref).join('.');
  for (const { file, parsed } of files) {
    for (const { text, isDo, line } of parsed.statements) {
      const crea = text.match(re((isDo ? String.raw`\b` : '^') + CREATE_TABLE));
      if (crea && schemas.includes(normalizar(crea[1])[0])) tablas.set(clave(crea[1]), { file, line });
      const alter = text.match(ALTER_RLS);
      if (alter?.[2].toLowerCase() === 'enable') activas.add(clave(alter[1]));
      else if (alter && schemas.includes(normalizar(alter[1])[0])) problemas.push({ file, line, message: `Se desactiva RLS en ${clave(alter[1])}.` });
      const pol = text.match(POLICY);
      if (pol) politicas.add(clave(pol[1]));
      const drop = text.match(DROP_TABLE);
      if (drop) for (const [r] of drop[1].matchAll(new RegExp(REF, 'gu'))) tablas.delete(clave(r));
    }
  }
  for (const [tabla, sitio] of tablas) {
    if (!activas.has(tabla)) problemas.push({ ...sitio, message: `La tabla nueva ${tabla} no activa RLS (ALTER TABLE ... ENABLE ROW LEVEL SECURITY).` });
    if (!politicas.has(tabla)) problemas.push({ ...sitio, message: `La tabla nueva ${tabla} no tiene ninguna CREATE POLICY.` });
  }
  return problemas;
}

const git = (...a) => execFileSync('git', a, { encoding: 'utf8', maxBuffer: 64 * 1024 * 1024, stdio: ['ignore', 'pipe', 'pipe'] });

function cambios(base, rutas) {
  if (!base || /^0+$/.test(base)) {
    notice('Sin commit anterior con el que comparar: se revisan todas las migraciones.');
    return git('ls-files', '-z', '--', ...rutas).split('\0').filter(Boolean).map((file) => ({ estado: 'A', file }));
  }
  const campos = git('diff', '--relative', '--no-renames', '--name-status', '-z', `${base}...HEAD`, '--', ...rutas).split('\0').filter(Boolean);
  const res = [];
  for (let i = 0; i < campos.length; i += 2) res.push({ estado: campos[i], file: campos[i + 1] });
  return res;
}

function aplicaRls(modo, parseados) {
  if (modo !== 'auto') return modo === 'true';
  if (existsSync('supabase')) return true;
  if (Object.keys(allDeps(readPackage('.'))).some((d) => d.startsWith('@supabase/'))) return true;
  // Sin Supabase, conceder permisos a estos roles indica que la tabla se expone por API (PostgREST, Neon Data API).
  return parseados.some(({ parsed }) => parsed.statements.some((s) => /^grant\b[\s\S]*\bto\b[\s\S]*\b(anon|anonymous|authenticated)\b/i.test(s.text)));
}

function main() {
  const { values: o } = parseArgs({
    options: {
      base: { type: 'string', default: '' },
      paths: { type: 'string', default: '' },
      marker: { type: 'string', default: 'burguera:destructive-approved' },
      'require-rls': { type: 'string', default: 'auto' },
      schemas: { type: 'string', default: 'public' },
    },
  });
  if (!['auto', 'true', 'false'].includes(o['require-rls'])) throw new Error('require-rls debe ser auto, true o false.');
  const pedidas = lista(o.paths);
  const falta = pedidas.find((r) => !existsSync(r));
  if (falta) throw new Error(`No existe la ruta de migraciones ${falta}.`);
  const rutas = pedidas.length ? pedidas : RUTAS.filter((r) => existsSync(r));
  if (!rutas.length) {
    warning(`No hay carpeta de migraciones (${RUTAS.join(', ')}). Indica migrations-paths si está en otro sitio.`);
    return 0;
  }

  const sql = cambios(o.base, rutas).filter((c) => /\.sql$/i.test(c.file) && !ES_REVERSION.test(c.file));
  for (const c of sql) {
    if (c.estado === 'D') warning('Se borra una migración que ya existía. El historial de migraciones no debería reescribirse.', c);
    if (c.estado === 'M') warning('Se modifica una migración que ya existía. Si ya está aplicada, crea una nueva.', c);
  }
  const parseados = sql.filter((c) => c.estado !== 'D').map(({ file }) => ({ file, parsed: parseSql(readFileSync(file, 'utf8')) }));
  console.log(`Migraciones revisadas en ${rutas.join(', ')}: ${parseados.length}`);
  for (const { file } of parseados) console.log(`  ${file}`);

  let fallos = 0;
  for (const { file, parsed } of parseados) {
    const aprobado = hasMarker(parsed, o.marker);
    for (const { rule, line } of findDestructive(parsed)) {
      if (aprobado) warning(`${rule} aprobado con el marcador ${o.marker}.`, { file, line });
      else {
        fallos += 1;
        error(`${rule} sin aprobar. Si es intencionado y Mati lo ha aprobado, añade al archivo el comentario "-- ${o.marker}: motivo".`, { file, line });
      }
    }
  }
  if (aplicaRls(o['require-rls'], parseados)) {
    for (const p of findRlsProblems(parseados, lista(o.schemas))) {
      fallos += 1;
      error(p.message, p);
    }
  } else console.log('Comprobación de RLS: no aplica en este proyecto.');
  console.log(fallos ? `Problemas encontrados: ${fallos}` : 'Migraciones correctas.');
  return fallos ? 1 : 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    process.exitCode = main();
  } catch (e) {
    error(`No se han podido revisar las migraciones: ${e.stderr?.trim() || e.message}`);
    process.exitCode = 2;
  }
}
