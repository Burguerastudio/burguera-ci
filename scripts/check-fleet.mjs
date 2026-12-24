#!/usr/bin/env node
// Audita, en modo SOLO LECTURA, todos los repos no archivados de un propietario de GitHub.
// Usa la sesión de gh (todas las llamadas son GET); el script nunca lee ni imprime el token.
//
// Uso: node scripts/check-fleet.mjs [--owner X] [--markdown informe.md] [--json]
//      [--max-branches 5] [--concurrency 8]
//
// Semáforo:
//   verde     cumple los cinco controles y no pasa del máximo de ramas
//   rojo      no llama a burguera-ci y tampoco consta protección en la rama principal
//   amarillo  cualquier otro caso
//   error     no se ha podido auditar (no detiene al resto)
// Salida: 0 auditoría completada, 1 no se ha podido listar la flota, 2 argumentos incorrectos.
import { execFile } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { setTimeout as esperar } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { parseArgs, promisify } from 'node:util';

const ejecutar = promisify(execFile);
const CI = 'burguera-ci';
const CONTROLES = [['ci', 'CI común'], ['protection', 'Protección'], ['antiSlop', 'Anti-slop'], ['playwright', 'Playwright'], ['sentry', 'Sentry']];
const ICONO = { verde: '🟢', amarillo: '🟡', rojo: '🔴', error: '⚪' };

export function classify(c, maxBranches) {
  if (!c.ci && !c.protection) return 'rojo';
  return CONTROLES.every(([k]) => c[k] === true) && c.branches <= maxBranches ? 'verde' : 'amarillo';
}

export const callsCi = (yaml, owner) => yaml.split('\n').some((l) =>
  l.replace(/(^|\s)#.*$/, '').toLowerCase().includes(`${owner}/${CI}/.github/workflows/`.toLowerCase()));

export const hasPlaywright = (rutas) => rutas.some((r) =>
  /(^|\/)playwright\.config\.[cm]?[jt]s$/.test(r) || /(^|\/)(e2e|tests)\/(.*\/)?[^/]+\.(spec|e2e)\.[cm]?[jt]sx?$/.test(r));

export const hasSentry = (pkg) => Object.keys({ ...pkg.dependencies, ...pkg.devDependencies }).some((d) => d.startsWith('@sentry/'));

// GET a la API. Devuelve el texto, o un error con el código HTTP en .status.
// Los cortes de red y los 5xx se reintentan.
async function api(ruta, ...args) {
  for (let intento = 1; ; intento += 1) try {
    const { stdout } = await ejecutar('gh', ['api', '--method', 'GET', ...args, ruta], { maxBuffer: 64 * 1024 * 1024 });
    return stdout;
  } catch (e) {
    const status = Number(/HTTP (\d{3})/.exec(e.stderr ?? '')?.[1]) || null;
    if (intento < 4 && e.code !== 'ENOENT' && (!status || status >= 500)) {
      await esperar(intento * 1000);
      continue;
    }
    throw Object.assign(new Error((e.stderr || e.message).trim().split('\n')[0]), { status });
  }
}
const apiJson = async (ruta) => JSON.parse(await api(ruta));

async function listarRepos(owner) {
  const [yo, cuenta] = await Promise.all([apiJson('user').catch(() => null), apiJson(`users/${owner}`)]);
  const propio = yo?.login.toLowerCase() === owner.toLowerCase();
  const ruta = propio ? 'user/repos?affiliation=owner&per_page=100'
    : cuenta.type === 'Organization' ? `orgs/${owner}/repos?type=all&per_page=100` : `users/${owner}/repos?per_page=100`;
  const paginas = JSON.parse(await api(ruta, '--paginate', '--slurp'));
  return { completo: propio || cuenta.type === 'Organization', repos: paginas.flat().filter((r) => !r.archived) };
}

// true o false si se sabe; null si GitHub no deja consultarlo (403, por ejemplo por el plan de la cuenta).
async function proteccion(base, rama, notes) {
  const ref = encodeURIComponent(rama);
  let vetado = false;
  try {
    const reglas = await apiJson(`${base}/rules/branches/${ref}`);
    if (reglas.length) {
      notes.push(`ruleset: ${[...new Set(reglas.map((r) => r.type))].join(', ')}`);
      return true;
    }
  } catch (e) {
    if (e.status === 403) vetado = true;
    else if (e.status !== 404) throw e;
  }
  try {
    await apiJson(`${base}/branches/${ref}/protection`);
    notes.push('branch protection clásica');
    return true;
  } catch (e) {
    if (e.status === 403) vetado = true;
    else if (e.status !== 404) throw e;
  }
  if (vetado) notes.push('GitHub no permite consultar la protección (403)');
  return vetado ? null : false;
}

async function auditar(repo, owner, maxBranches) {
  const base = `repos/${owner}/${repo.name}`;
  const rama = repo.default_branch;
  const notes = [];
  const salida = { name: repo.name, private: repo.private, defaultBranch: rama, pushedAt: repo.pushed_at, notes };
  try {
    const arbol = await apiJson(`${base}/git/trees/${encodeURIComponent(rama)}?recursive=1`).catch((e) => {
      if (e.status !== 409 && e.status !== 404) throw e;
      notes.push('repo vacío');
      return { tree: [] };
    });
    if (arbol.truncated) notes.push('árbol de ficheros incompleto: repo muy grande');
    if (rama !== 'main') notes.push(`la rama principal es ${rama}, no main`);
    const rutas = arbol.tree.filter((x) => x.type === 'blob').map((x) => x.path);
    const leer = (r) => api(`${base}/contents/${r.split('/').map(encodeURIComponent).join('/')}?ref=${encodeURIComponent(rama)}`, '-H', 'Accept: application/vnd.github.raw+json');
    const leerTodos = (lista) => Promise.all(lista.map(leer));

    const flujos = rutas.filter((r) => /^\.github\/workflows\/[^/]+\.ya?ml$/.test(r));
    const paquetes = rutas.filter((r) => /(^|\/)package\.json$/.test(r) && !r.includes('node_modules/')).sort((a, b) => a.length - b.length).slice(0, 10);
    const [yamls, claude, pkgs, protection, ramas] = await Promise.all([
      leerTodos(flujos),
      leerTodos(rutas.filter((r) => r === 'CLAUDE.md')),
      leerTodos(paquetes),
      rutas.length ? proteccion(base, rama, notes) : false,
      api(`${base}/branches?per_page=100`, '--paginate', '--slurp').then((t) => JSON.parse(t).flat().length),
    ]);
    const esBase = repo.name === CI;
    if (esBase) notes.push('es la propia base de CI: se llama a sí misma con rutas locales');
    if (!claude.length) notes.push('sin CLAUDE.md');
    if (ramas > maxBranches) notes.push(`${ramas} ramas abiertas`);
    const checks = {
      ci: yamls.some((y) => callsCi(y, owner) || (esBase && y.includes('./.github/workflows/ci-'))),
      protection,
      antiSlop: claude.some((c) => /anti[-\s]?slop/i.test(c)),
      playwright: hasPlaywright(rutas),
      sentry: pkgs.some((p) => {
        try { return hasSentry(JSON.parse(p)); } catch { notes.push('un package.json no es JSON válido'); return false; }
      }),
      branches: ramas,
    };
    return { ...salida, status: classify(checks, maxBranches), checks };
  } catch (e) {
    return { ...salida, status: 'error', checks: null, notes: [...notes, `error: ${e.message}`] };
  }
}

async function enParalelo(items, limite, fn) {
  const res = new Array(items.length);
  let siguiente = 0;
  await Promise.all(Array.from({ length: Math.min(limite, items.length) }, async () => {
    while (siguiente < items.length) {
      const i = siguiente;
      siguiente += 1;
      res[i] = await fn(items[i]);
    }
  }));
  return res;
}

const marca = (v) => (v === true ? 'sí' : v === null ? '?' : 'no');
const celdas = (r) => (r.checks ? [...CONTROLES.map(([k]) => marca(r.checks[k])), String(r.checks.branches)] : [...CONTROLES.map(() => '-'), '-']);

export function toMarkdown(inf) {
  const esc = (s) => s.replace(/\|/g, '\\|').replace(/\s+/g, ' ');
  const { counts: c } = inf;
  return [
    `# Informe de flota: ${inf.owner}`,
    '',
    `Generado: ${inf.generatedAt}. Repos no archivados: ${inf.repos.length}.`,
    '',
    `Verde: ${c.verde}, amarillo: ${c.amarillo}, rojo: ${c.rojo}, error: ${c.error}.`,
    '',
    `| Estado | Repo | ${CONTROLES.map(([, t]) => t).join(' | ')} | Ramas | Notas |`,
    `| --- | --- | ${CONTROLES.map(() => '---').join(' | ')} | --- | --- |`,
    ...inf.repos.map((r) => `| ${ICONO[r.status]} ${r.status} | ${esc(r.name)} | ${celdas(r).join(' | ')} | ${esc(r.notes.join('; '))} |`),
    '',
    `Criterio: verde si cumple los cinco controles y no pasa de ${inf.maxBranches} ramas; rojo si no llama a ${CI} y no consta protección en la rama principal; amarillo en el resto. "?" significa que GitHub no deja consultarlo.`,
    '',
  ].join('\n');
}

function toConsole(inf) {
  const filas = [['', 'Repo', ...CONTROLES.map(([, t]) => t), 'Ramas'], ...inf.repos.map((r) => [ICONO[r.status], r.name, ...celdas(r)])];
  const ancho = filas[0].map((_, i) => Math.max(...filas.map((f) => f[i].length)));
  const lineas = filas.map((f) => f.map((x, i) => x.padEnd(ancho[i])).join('  ').trimEnd());
  const { counts: c } = inf;
  const errores = inf.repos.filter((r) => r.status === 'error').map((r) => `${r.name}: ${r.notes.at(-1)}`);
  return [...lineas, '', `Repos: ${inf.repos.length}. Verde: ${c.verde}, amarillo: ${c.amarillo}, rojo: ${c.rojo}, error: ${c.error}`, ...errores].join('\n');
}

async function main() {
  let o;
  try {
    ({ values: o } = parseArgs({
      options: {
        owner: { type: 'string', default: 'Burguerastudio' },
        markdown: { type: 'string' },
        json: { type: 'boolean', default: false },
        'max-branches': { type: 'string', default: '5' },
        concurrency: { type: 'string', default: '8' },
      },
    }));
    if (!/^[\w-]+$/.test(o.owner)) throw new Error('--owner no es válido.');
    for (const k of ['max-branches', 'concurrency']) if (!/^[1-9]\d*$/.test(o[k])) throw new Error(`--${k} debe ser un entero positivo.`);
  } catch (e) {
    console.error(e.message);
    return 2;
  }
  const maxBranches = Number(o['max-branches']);
  let flota;
  try {
    flota = await listarRepos(o.owner);
  } catch (e) {
    console.error(`No se ha podido listar la flota de ${o.owner}: ${e.message}`);
    return 1;
  }
  if (!flota.completo) console.error(`Aviso: con esta sesión solo se ven los repos públicos de ${o.owner}.`);
  const orden = ['rojo', 'error', 'amarillo', 'verde'];
  const repos = (await enParalelo(flota.repos, Number(o.concurrency), (r) => auditar(r, o.owner, maxBranches)))
    .sort((a, b) => orden.indexOf(a.status) - orden.indexOf(b.status) || a.name.localeCompare(b.name));
  const counts = { verde: 0, amarillo: 0, rojo: 0, error: 0 };
  for (const r of repos) counts[r.status] += 1;
  const informe = { owner: o.owner, generatedAt: new Date().toISOString(), maxBranches, counts, repos };
  if (o.markdown) writeFileSync(o.markdown, toMarkdown(informe));
  console.log(o.json ? JSON.stringify(informe, null, 2) : toConsole(informe));
  return 0;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) process.exitCode = await main();
