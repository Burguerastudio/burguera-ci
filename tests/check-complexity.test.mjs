// Complejidad ciclomática, con y sin línea base. Necesita las herramientas: npm ci --prefix tools/calidad
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const SCRIPT = fileURLToPath(new URL('../scripts/check-complexity.mjs', import.meta.url));
const WORKFLOW = fileURLToPath(new URL('../.github/workflows/ci-common.yml', import.meta.url));
const BASE = 'linea-base.json';

// Cuerpo con la complejidad pedida: 1 de partida y 1 más por cada if.
const cuerpo = (n) => `{\n${'  if (a) a += 1;\n'.repeat(n - 1)}}`;
const fn = (nombre, n) => `export function ${nombre}(a) ${cuerpo(n)}\n`;
const flecha = (nombre, n) => `export const ${nombre} = (a) => ${cuerpo(n)};\n`;
const base = (funciones, max = 15) => `${JSON.stringify({ max, funciones }, null, 2)}\n`;

const repo = (t) => {
  const cwd = mkdtempSync(join(tmpdir(), 'complejidad-'));
  t.after(() => rmSync(cwd, { recursive: true, force: true }));
  // Sin la configuración de git de la máquina: ni firma de commits ni hooks.
  const git = (...a) => execFileSync('git', ['-c', 'user.name=t', '-c', 'user.email=t@example.com', ...a], {
    cwd, encoding: 'utf8', env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
  }).trim();
  const put = (f, s) => { mkdirSync(dirname(join(cwd, f)), { recursive: true }); writeFileSync(join(cwd, f), s); git('add', '-A'); };
  const borrar = (f) => { rmSync(join(cwd, f)); git('add', '-A'); };
  const commit = () => { git('commit', '-qm', 'x'); return git('rev-parse', 'HEAD'); };
  const run = (env = {}, carpeta = '.') => {
    const r = spawnSync(process.execPath, [SCRIPT, carpeta], { cwd, encoding: 'utf8', env: { PATH: process.env.PATH, ...env } });
    return { code: r.status, out: r.stdout + r.stderr };
  };
  const leer = (f) => readFileSync(join(cwd, f), 'utf8');
  git('init', '-qb', 'main');
  return { cwd, put, borrar, commit, run, leer };
};

// Repo con una función heredada de 20 en a.js y su línea base, ya en la rama base.
const heredado = (t, funciones = { 'a.js': { "Function 'vieja'": [20] } }, codigo = fn('vieja', 20)) => {
  const r = repo(t);
  r.put('a.js', codigo);
  r.put(BASE, base(funciones));
  r.commit();
  return { ...r, medir: (env = {}) => r.run({ LINEA_BASE: BASE, COMPARAR_CON: 'HEAD', ...env }) };
};

test('sin línea base: mensajes y código de salida de siempre', (t) => {
  const r = repo(t);
  assert.deepEqual(r.run(), { code: 0, out: 'No hay archivos JavaScript ni TypeScript que medir.\n' });
  r.put('a.js', `${fn('justa', 15)}${fn('larga', 16)}`);
  r.put('b.js', `// eslint-disable-next-line complexity -- motivo\n${fn('perdonada', 30)}`);
  r.put('c.js', 'function (');
  const esperado = [
    "[error] a.js:17 Function 'larga' has a complexity of 16. Maximum allowed is 15.",
    '[warning] c.js:1 No se ha podido analizar: Parsing error: Identifier expected.',
    'Complejidad ciclomática: 3 archivos medidos, 1 funciones por encima de 15.',
    '',
  ].join('\n');
  assert.deepEqual(r.run(), { code: 1, out: esperado });
  // Vacía, o con COMPARAR_CON (el workflow lo pasa siempre), es lo mismo que no tenerla.
  assert.deepEqual(r.run({ LINEA_BASE: '', COMPARAR_CON: 'HEAD^1' }), { code: 1, out: esperado });
  assert.equal(r.run({ MAX_COMPLEXITY: '16' }).code, 0);
});

test('línea base igual a la foto: pasa y no avisa', (t) => {
  const r = heredado(t).medir();
  assert.equal(r.code, 0, r.out);
  assert.doesNotMatch(r.out, /\[(error|warning)\]/);
});

test('función nueva por encima del máximo: falla con archivo y línea', (t) => {
  const r = heredado(t);
  r.put('b.js', `\n${fn('nueva', 16)}`);
  const { code, out } = r.medir();
  assert.equal(code, 1);
  assert.match(out, /\[error\] b\.js:2 Function 'nueva'.*16/);
  assert.doesNotMatch(out, /\[error\] a\.js/);
});

test('renombrar o mover de archivo una función de la lista cuenta como nueva', (t) => {
  const r = heredado(t);
  r.put('a.js', fn('otra', 20));
  const renombrada = r.medir();
  assert.equal(renombrada.code, 1);
  assert.match(renombrada.out, /\[error\] a\.js:1 Function 'otra'/);
  r.borrar('a.js');
  r.put('b.js', fn('vieja', 20));
  const movida = r.medir();
  assert.equal(movida.code, 1);
  assert.match(movida.out, /\[error\] b\.js:1 Function 'vieja'/);
});

test('función de la lista que sube: falla con archivo y línea', (t) => {
  const r = heredado(t);
  r.put('a.js', `\n\n${fn('vieja', 21)}`);
  const { code, out } = r.medir();
  assert.equal(code, 1);
  assert.match(out, /\[error\] a\.js:3 Function 'vieja' sube de 20 a 21/);
});

test('función de la lista que baja: avisa con el valor nuevo y pasa', (t) => {
  const r = heredado(t);
  r.put('a.js', fn('vieja', 18));
  const { code, out } = r.medir();
  assert.equal(code, 0, out);
  assert.match(out, /\[warning\] a\.js:1 Function 'vieja' baja de 20 a 18.*recorta/i);
});

test('función de la lista que desaparece: avisa y pasa', (t) => {
  const r = heredado(t);
  r.put('a.js', fn('vieja', 15));
  const bajada = r.medir();
  assert.equal(bajada.code, 0, bajada.out);
  assert.match(bajada.out, /\[warning\] linea-base\.json a\.js: Function 'vieja' \(20\)/);
  // Sin ningún archivo que medir, la línea base se sigue revisando.
  r.borrar('a.js');
  const borrada = r.medir();
  assert.equal(borrada.code, 0, borrada.out);
  assert.match(borrada.out, /\[warning\] linea-base\.json a\.js: Function 'vieja' \(20\)/);
});

test('un archivo que no se puede analizar no da sus funciones por desaparecidas', (t) => {
  const r = heredado(t);
  r.put('a.js', 'function (');
  const { out } = r.medir();
  assert.match(out, /\[warning\] a\.js:1 No se ha podido analizar/);
  assert.doesNotMatch(out, /recorta/i);
});

test('repetidas con el mismo nombre: se comparan las listas ordenadas', (t) => {
  const r = heredado(t, { 'a.js': { 'Arrow function': [30, 20] } }, flecha('x', 20) + flecha('y', 30));
  assert.equal(r.medir().code, 0);

  r.put('a.js', flecha('y', 30) + flecha('x', 20)); // otro orden, misma lista
  assert.equal(r.medir().code, 0);

  r.put('a.js', flecha('x', 25) + flecha('y', 30));
  const sube = r.medir();
  assert.equal(sube.code, 1);
  assert.match(sube.out, /\[error\] a\.js:1 Arrow function sube de 20 a 25/);

  r.put('a.js', flecha('x', 20) + flecha('y', 30) + flecha('z', 16));
  const sobra = r.medir();
  assert.equal(sobra.code, 1);
  assert.equal(sobra.out.match(/\[error\]/g).length, 1, sobra.out);
  assert.match(sobra.out, /\[error\] a\.js:53 Arrow function.*16/);

  r.put('a.js', flecha('y', 30));
  const falta = r.medir();
  assert.equal(falta.code, 0, falta.out);
  assert.match(falta.out, /\[warning\] linea-base\.json a\.js: Arrow function \(20\)/);
});

test('cambiar de línea no afecta', (t) => {
  const r = heredado(t);
  r.put('a.js', `${fn('corta', 3)}\n\n${fn('vieja', 20)}`);
  const { code, out } = r.medir();
  assert.equal(code, 0, out);
  assert.doesNotMatch(out, /\[(error|warning)\]/);
});

test('eslint-disable y configuración dentro del código no se saltan la línea base', (t) => {
  for (const comentario of [
    '// eslint-disable-next-line complexity -- motivo',
    '/* eslint-disable */',
    '/* eslint complexity: off */',
    '/* eslint complexity: ["error", 100] */',
  ]) {
    const r = heredado(t);
    r.put('b.js', `${comentario}\n${fn('tapada', 40)}`);
    const { code, out } = r.medir();
    assert.equal(code, 1, comentario);
    assert.match(out, /\[error\] b\.js:2 Function 'tapada'.*40/, comentario);
  }
});

test('un eslint-disable que ya está en la línea base pasa', (t) => {
  const r = heredado(t, undefined, `// eslint-disable-next-line complexity -- motivo\n${fn('vieja', 20)}`);
  const { code, out } = r.medir();
  assert.equal(code, 0, out);
});

test('la línea base no puede crecer respecto a la rama base', (t) => {
  const r = heredado(t, { 'a.js': { 'Arrow function': [20], "Function 'vieja'": [20] } }, fn('vieja', 20) + flecha('x', 20));
  const casos = [
    ['sube un valor', fn('vieja', 22) + flecha('x', 20), { 'a.js': { 'Arrow function': [20], "Function 'vieja'": [22] } }, /linea-base\.json a\.js: Function 'vieja'.*20.*22/],
    ['añade una función', fn('vieja', 20) + flecha('x', 20) + fn('nueva', 17), { 'a.js': { 'Arrow function': [20], "Function 'nueva'": [17], "Function 'vieja'": [20] } }, /linea-base\.json a\.js: Function 'nueva'.*17/],
    ['añade una repetida', fn('vieja', 20) + flecha('x', 20) + flecha('y', 16), { 'a.js': { 'Arrow function': [20, 16], "Function 'vieja'": [20] } }, /linea-base\.json a\.js: Arrow function.*16/],
  ];
  for (const [nombre, codigo, funciones, mensaje] of casos) {
    r.put('a.js', codigo);
    r.put(BASE, base(funciones));
    const { code, out } = r.medir();
    assert.equal(code, 1, nombre);
    assert.equal(out.match(/\[error\]/g).length, 1, out);
    assert.match(out, mensaje, nombre);
  }
});

test('recortar la línea base pasa', (t) => {
  const r = heredado(t);
  r.put('a.js', fn('vieja', 18));
  r.put(BASE, base({ 'a.js': { "Function 'vieja'": [18] } }));
  const baja = r.medir();
  assert.equal(baja.code, 0, baja.out);
  assert.doesNotMatch(baja.out, /\[(error|warning)\]/);
  r.put('a.js', fn('vieja', 5));
  r.put(BASE, base({}));
  assert.equal(r.medir().code, 0);
});

test('compara con el primer padre de un commit, como en un PR', (t) => {
  const r = heredado(t);
  r.put('a.js', fn('vieja', 25));
  r.put(BASE, base({ 'a.js': { "Function 'vieja'": [25] } }));
  r.commit();
  assert.equal(r.medir({ COMPARAR_CON: 'HEAD^1' }).code, 1);
  assert.equal(r.medir({ COMPARAR_CON: 'HEAD' }).code, 0);
});

test('línea base creada por primera vez: pasa y lo dice', (t) => {
  const r = repo(t);
  r.put('a.js', fn('vieja', 20));
  r.commit();
  r.put(BASE, base({ 'a.js': { "Function 'vieja'": [20] } }));
  const { code, out } = r.run({ LINEA_BASE: BASE, COMPARAR_CON: 'HEAD' });
  assert.equal(code, 0, out);
  assert.match(out, /\[notice\] linea-base\.json .*no existía/);
  assert.doesNotMatch(out, /\[(error|warning)\]/);
});

test('sin rama base con la que comparar: avisa y sigue con el resto', (t) => {
  const r = heredado(t);
  for (const COMPARAR_CON of ['', 'no-existe', 'HEAD^1']) {
    const { code, out } = r.medir({ COMPARAR_CON });
    assert.equal(code, 0, out);
    assert.match(out, /\[warning\] linea-base\.json .*COMPARAR_CON/);
  }
  r.put('b.js', fn('nueva', 16));
  assert.equal(r.medir({ COMPARAR_CON: '' }).code, 1);
});

test('falta el archivo de la línea base: falla y lo dice', (t) => {
  const r = heredado(t);
  const { code, out } = r.medir({ LINEA_BASE: 'no/existe.json' });
  assert.equal(code, 1);
  assert.match(out, /\[error\] No existe la línea base no\/existe\.json/);
});

test('JSON inválido o con otro formato: falla y dice por qué', (t) => {
  const r = heredado(t);
  for (const [texto, motivo] of [
    ['{ "max": 15,', /no es un JSON válido/],
    ['null', /objeto/],
    ['[]', /objeto/],
    ['{ "funciones": {} }', /"max"/],
    ['{ "max": 15 }', /"funciones"/],
    [base({ 'a.js': [20] }), /a\.js/],
    [base({ 'a.js': { f: 20 } }), /a\.js.*f/],
    [base({ 'a.js': { f: [] } }), /a\.js.*f/],
    [base({ 'a.js': { f: ['20'] } }), /a\.js.*f/],
    [base({ 'a.js': { f: [20.5] } }), /a\.js.*f/],
    [base({ 'a.js': { f: [20, 30] } }), /a\.js.*f.*mayor a menor/],
    [base({ 'a.js': { f: [15] } }), /a\.js.*f.*15/],
  ]) {
    r.put(BASE, texto);
    const { code, out } = r.medir();
    assert.equal(code, 1, texto);
    assert.match(out, /^\[error\] linea-base\.json /, texto);
    assert.match(out, motivo, texto);
    assert.doesNotMatch(out, /node:internal|\n\s+at /, texto);
  }
});

test('max distinto del de la CI: falla', (t) => {
  const { code, out } = heredado(t).medir({ MAX_COMPLEXITY: '12' });
  assert.equal(code, 1);
  assert.match(out, /\[error\] linea-base\.json .*15.*12/);
});

test('el máximo se puede bajar, con las funciones que asoman, pero no subir', (t) => {
  const r = heredado(t, undefined, fn('vieja', 20) + fn('media', 14));
  r.put(BASE, base({ 'a.js': { "Function 'media'": [14], "Function 'vieja'": [20] } }, 12));
  const baja = r.medir({ MAX_COMPLEXITY: '12' });
  assert.equal(baja.code, 0, baja.out);
  r.put(BASE, base({ 'a.js': { "Function 'vieja'": [20] } }, 18));
  const sube = r.medir({ MAX_COMPLEXITY: '18' });
  assert.equal(sube.code, 1);
  assert.match(sube.out, /\[error\] linea-base\.json .*15.*18/);
});

test('genera la línea base, estable y lista para usar', (t) => {
  const r = repo(t);
  r.put('src/b.ts', `export class C { async ejecutar(a: number) ${cuerpo(27)}\n static async ejecutar(a: number) ${cuerpo(17)} }\n${flecha('x', 16)}${flecha('y', 38)}`);
  r.put('src/a.js', `// eslint-disable-next-line complexity -- motivo\n${fn('tapada', 20)}${fn('corta', 15)}`);
  const generar = r.run({ ESCRIBIR_LINEA_BASE: 'calidad/base.json' });
  assert.equal(generar.code, 0, generar.out);
  assert.equal(r.leer('calidad/base.json'), `{
  "max": 15,
  "funciones": {
    "src/a.js": {
      "Function 'tapada'": [20]
    },
    "src/b.ts": {
      "Arrow function": [38, 16],
      "Async method 'ejecutar'": [27],
      "Static async method 'ejecutar'": [17]
    }
  }
}
`);
  const medir = r.run({ LINEA_BASE: 'calidad/base.json' });
  assert.equal(medir.code, 0, medir.out);
});

test('en un monorepo las rutas son relativas a la carpeta medida', (t) => {
  const r = repo(t);
  r.put('apps/web/src/a.js', fn('vieja', 20));
  assert.equal(r.run({ ESCRIBIR_LINEA_BASE: BASE, GITHUB_WORKSPACE: r.cwd }, 'apps/web').code, 0);
  assert.deepEqual(JSON.parse(r.leer(`apps/web/${BASE}`)).funciones, { 'src/a.js': { "Function 'vieja'": [20] } });
  r.put('apps/web/src/a.js', fn('vieja', 20)); // deja el JSON en el índice
  r.commit();

  r.put('apps/web/src/a.js', fn('vieja', 21));
  r.put(`apps/web/${BASE}`, base({ 'src/a.js': { "Function 'vieja'": [21] } }));
  const env = { LINEA_BASE: BASE, COMPARAR_CON: 'HEAD', GITHUB_WORKSPACE: r.cwd, GITHUB_ACTIONS: 'true' };
  const subida = r.run(env, 'apps/web');
  assert.equal(subida.code, 1);
  assert.match(subida.out, /^::error file=apps\/web\/linea-base\.json::/m);
  r.put(`apps/web/${BASE}`, base({ 'src/a.js': { "Function 'vieja'": [20] } }));
  const funcion = r.run(env, 'apps/web');
  assert.equal(funcion.code, 1);
  assert.match(funcion.out, /^::error file=apps\/web\/src\/a\.js,line=1::/m);

  // También con el JSON por encima de la carpeta medida.
  r.put('apps/web/src/a.js', fn('vieja', 20));
  r.put('otra.json', base({ 'src/a.js': { "Function 'vieja'": [20] } }));
  r.commit();
  const fuera = r.run({ LINEA_BASE: '../../otra.json', COMPARAR_CON: 'HEAD' }, 'apps/web');
  assert.equal(fuera.code, 0, fuera.out);
  assert.doesNotMatch(fuera.out, /\[(error|warning|notice)\]/);
});

test('ci-common.yml pasa la línea base y solo entonces trae el commit anterior', () => {
  const yml = readFileSync(WORKFLOW, 'utf8');
  assert.match(yml, /\n {6}complexity-baseline:\n {8}description: .+\n {8}type: string\n {8}default: ""\n/);
  assert.match(yml, /fetch-depth: \$\{\{ inputs\.complexity-baseline != '' && 2 \|\| 1 \}\}/);
  assert.match(yml, /LINEA_BASE: \$\{\{ inputs\.complexity-baseline \}\}\n\s+COMPARAR_CON: HEAD\^1\n/);
});
