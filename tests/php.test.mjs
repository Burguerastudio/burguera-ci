import assert from 'node:assert/strict';
import { spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { createServer } from 'node:http';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';
import { esRevisable, leerSalidaPhp } from '../scripts/check-php-syntax.mjs';
import { detectPhp } from '../scripts/detect-php.mjs';
import { detectPlaywright } from '../scripts/detect-playwright.mjs';
import { comprobar, credenciales, elegirUrl, mascaras } from '../scripts/resolve-e2e.mjs';
import { argumentosPhpcs, buscarNorma } from '../scripts/run-phpcs.mjs';

const carpeta = (t, files) => {
  const root = mkdtempSync(join(tmpdir(), 'php-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), typeof c === 'string' ? c : JSON.stringify(c));
  }
  return root;
};

test('sintaxis: entran los .php, menos vendor y node_modules a cualquier nivel', () => {
  for (const f of ['index.php', 'modulos/panel/a.PHP', 'proveedores/vendor.php']) assert.equal(esRevisable(f), true, f);
  for (const f of ['vendor/a.php', 'public_html/x/vendor/b/c.php', 'node_modules/a.php', 'a.js', 'php']) assert.equal(esRevisable(f), false, f);
});

test('sintaxis: saca línea y mensaje de lo que escribe php -l', () => {
  assert.deepEqual(leerSalidaPhp('\nParse error: syntax error, unexpected token "}" in /r/a b.php on line 7\nErrors parsing /r/a b.php\n'), [
    { grave: true, mensaje: 'Parse error: syntax error, unexpected token "}"', line: 7 },
  ]);
  assert.equal(leerSalidaPhp('Deprecated: algo viejo in /r/a.php on line 3\nNo syntax errors detected in /r/a.php')[0].grave, false);
  assert.deepEqual(leerSalidaPhp('No syntax errors detected in /r/a.php'), []);
});

test('estilo: encuentra la configuración en el orden de PHP_CodeSniffer y subiendo hasta la raíz', (t) => {
  const root = carpeta(t, { 'phpcs.xml.dist': '', 'a/phpcs.xml': '', 'a/.phpcs.xml': '', 'b/c/x.php': '' });
  assert.equal(buscarNorma(root, join(root, 'a')), join(root, 'a/.phpcs.xml'));
  assert.equal(buscarNorma(root, join(root, 'b/c')), join(root, 'phpcs.xml.dist'));
  assert.equal(buscarNorma(join(root, 'b'), join(root, 'b/c')), null);
});

test('estilo: la configuración del repo manda; sin ella, el estándar por defecto con la lista de archivos', () => {
  const propia = argumentosPhpcs({ norma: '/r/phpcs.xml', declaraArchivos: true, estandar: 'PSR12', lista: '/t/l' });
  assert.ok(propia.includes('--standard=/r/phpcs.xml'));
  assert.ok(!propia.some((a) => a.startsWith('--file-list')));
  // Una configuración sin <file> no dice qué revisar: se le pasa la lista.
  assert.ok(argumentosPhpcs({ norma: '/r/phpcs.xml', declaraArchivos: false, lista: '/t/l' }).includes('--file-list=/t/l'));
  const defecto = argumentosPhpcs({ norma: null, estandar: 'PSR12', lista: '/t/l' });
  assert.ok(defecto.includes('--standard=PSR12') && defecto.includes('--file-list=/t/l'));
});

test('estilo: exclusiones y avisos', () => {
  const ignorar = (o) => argumentosPhpcs({ estandar: 'PSR12', lista: 'l', ...o }).find((a) => a.startsWith('--ignore='));
  assert.equal(ignorar({}), '--ignore=*/vendor/*,*/node_modules/*');
  assert.equal(ignorar({ excluir: '*/viejo/*,\n */otro/* ' }), '--ignore=*/vendor/*,*/node_modules/*,*/viejo/*,*/otro/*');
  assert.ok(argumentosPhpcs({ estandar: 'PSR12', lista: 'l' }).join(' ').includes('ignore_warnings_on_exit 1'));
  assert.ok(argumentosPhpcs({ estandar: 'PSR12', lista: 'l', avisosFallan: true }).join(' ').includes('ignore_warnings_on_exit 0'));
});

test('tests PHP: PHPUnit con su configuración, en cualquiera de sus nombres', (t) => {
  for (const f of ['phpunit.xml', 'phpunit.xml.dist', 'phpunit.dist.xml']) {
    const d = detectPhp({ root: carpeta(t, { [f]: '' }) });
    assert.equal(d['tests-command'], 'php vendor/bin/phpunit --fail-on-empty-test-suite');
  }
});

test('tests PHP: el comando propio sustituye a PHPUnit', (t) => {
  assert.equal(detectPhp({ root: carpeta(t, { 'phpunit.xml': '' }), testsCommand: 'php pruebas.php' })['tests-command'], 'php pruebas.php');
});

test('tests PHP: sin tests falla, y con permiso solo deja el comando vacío', (t) => {
  const root = carpeta(t, { 'a.php': '' });
  assert.throws(() => detectPhp({ root }), /allow-missing-tests/);
  assert.equal(detectPhp({ root, allowMissing: true })['tests-command'], '');
});

test('composer: se instala con lockfile; con paquetes y sin lockfile, falla', (t) => {
  const con = (json, extra = {}) => detectPhp({ root: carpeta(t, { 'phpunit.xml': '', 'composer.json': json, ...extra }) }).composer;
  assert.equal(con({ require: { 'a/b': '1' } }, { 'composer.lock': '{}' }), 'true');
  assert.equal(con({ require: { php: '>=8.4', 'ext-gd': '*' } }), 'true');
  assert.throws(() => con({ 'require-dev': { 'phpunit/phpunit': '^13' } }), /composer\.lock/);
  assert.equal(detectPhp({ root: carpeta(t, { 'phpunit.xml': '' }) }).composer, 'false');
});

test('tests PHP: la carpeta tiene que estar dentro del repo', (t) => {
  assert.throws(() => detectPhp({ root: carpeta(t, { 'phpunit.xml': '' }), workingDirectory: '..' }), /working-directory/);
});

test('playwright: configuración por archivo, por carpeta o en la carpeta de trabajo', (t) => {
  const root = carpeta(t, { 'package.json': {}, 'modulos/p/package.json': {}, 'modulos/p/playwright.config.js': 'x', 'web/e2e/playwright.config.ts': 'x' });
  assert.deepEqual(detectPlaywright({ root, config: 'modulos/p/playwright.config.js' }), { found: 'true', directory: 'modulos/p', config: 'playwright.config.js' });
  assert.deepEqual(detectPlaywright({ root, config: 'modulos/p' }), { found: 'true', directory: 'modulos/p', config: 'playwright.config.js' });
  assert.deepEqual(detectPlaywright({ root, workingDirectory: 'modulos/p' }), { found: 'true', directory: 'modulos/p', config: 'playwright.config.js' });
  // El package.json está más arriba que la configuración.
  assert.deepEqual(detectPlaywright({ root, config: 'web/e2e/' }), { found: 'true', directory: '.', config: 'web/e2e/playwright.config.ts' });
});

test('playwright: sin configuración falla, salvo permiso', (t) => {
  const root = carpeta(t, { 'package.json': {} });
  assert.throws(() => detectPlaywright({ root }), /playwright-config/);
  assert.equal(detectPlaywright({ root, allowMissing: true }).found, 'false');
  // Una ruta escrita a mano que no existe es una errata: el permiso no la tapa.
  assert.throws(() => detectPlaywright({ root, config: 'no/existe', allowMissing: true }), /no\/existe/);
  assert.throws(() => detectPlaywright({ root, config: '../fuera' }), /playwright-config/);
});

test('playwright: sin package.json, error claro', (t) => {
  assert.throws(() => detectPlaywright({ root: carpeta(t, { 'playwright.config.js': '' }) }), /package\.json/);
});

test('url: el input gana al secreto, y sin ninguno falla explicando qué crear', () => {
  assert.deepEqual(elegirUrl({ input: 'https://a.test/', secreto: 'https://b.test' }), { url: 'https://a.test', secreta: false });
  assert.deepEqual(elegirUrl({ input: '', secreto: ' https://b.test/staging/ ' }), { url: 'https://b.test/staging/', secreta: true });
  assert.throws(() => elegirUrl({}), /E2E_BASE_URL/);
  assert.equal(elegirUrl({ permitirFalta: true }), null);
});

test('url: una dirección mala se rechaza sin repetirla en el mensaje', () => {
  for (const mala of ['ftp://zona-privada.test', 'zona-privada', 'https://yo:zona-privada@a.test', 'https://zona-privada.test/?a=1']) {
    assert.throws(() => elegirUrl({ secreto: mala }), (e) => !e.message.includes('zona-privada'), mala);
  }
});

test('credenciales: por parejas o nada', () => {
  assert.deepEqual(credenciales({}), { http: null, login: null });
  assert.deepEqual(credenciales({ E2E_HTTP_USER: 'u', E2E_HTTP_PASSWORD: 'p' }).http, { usuario: 'u', clave: 'p' });
  assert.throws(() => credenciales({ E2E_HTTP_USER: 'u' }), /E2E_HTTP_PASSWORD/);
  assert.throws(() => credenciales({ E2E_LOGIN_PASSWORD: 'valor-privado' }), (e) => /E2E_LOGIN_USER/.test(e.message) && !e.message.includes('valor-privado'));
});

test('máscaras: credenciales, sus formas codificadas y la URL si es secreta', () => {
  const cred = { http: { usuario: 'ana', clave: 'a/b c' }, login: { usuario: 'x@y.test', clave: 'cla\nve' } };
  const m = mascaras({ url: 'https://s.test/z/', secreta: true }, cred);
  for (const v of ['ana', 'a/b c', 'a%2Fb%20c', Buffer.from('ana:a/b c').toString('base64'), 'x@y.test', 'x%40y.test', 'cla', 've', 'https://s.test/z/', 's.test']) assert.ok(m.includes(v), v);
  assert.deepEqual(mascaras({ url: 'https://s.test', secreta: false }, { http: null, login: null }), []);
  assert.ok(!m.includes(''));
});

const servidor = async (t, responder) => {
  const srv = createServer(responder).listen(0, 'localhost');
  t.after(() => srv.close());
  await new Promise((r) => srv.once('listening', r));
  return `http://localhost:${srv.address().port}`;
};
const PRISA = { intentos: 2, pausa: 1 };

test('comprobar: envía la autenticación básica y explica un 401', async (t) => {
  const espera = `Basic ${Buffer.from('ana:clave-ñ').toString('base64')}`;
  const url = await servidor(t, (req, res) => res.writeHead(req.headers.authorization === espera ? 200 : 401).end());
  await comprobar(url, { usuario: 'ana', clave: 'clave-ñ' }, PRISA);
  await assert.rejects(comprobar(url, null, PRISA), /E2E_HTTP_USER/);
  await assert.rejects(comprobar(url, { usuario: 'ana', clave: 'otra-clave' }, PRISA), (e) => /401/.test(e.message) && !e.message.includes('otra-clave'));
});

test('comprobar: reintenta un 503 pasajero y falla si no se va', async (t) => {
  let n = 0;
  const pasajero = await servidor(t, (_, res) => res.writeHead((n += 1) === 1 ? 503 : 200).end());
  await comprobar(pasajero, null, PRISA);
  assert.equal(n, 2);
  const roto = await servidor(t, (_, res) => res.writeHead(503).end());
  await assert.rejects(comprobar(roto, null, PRISA), /503/);
});

test('comprobar: sin conexión, el error no repite la dirección', async () => {
  await assert.rejects(comprobar('http://localhost:1/zona-privada', null, PRISA), (e) => /no responde/.test(e.message) && !e.message.includes('zona-privada'));
});

test('comprobar: un 404 o un 403 dejan seguir, porque los tests pueden usar otras rutas', async (t) => {
  const url = await servidor(t, (_, res) => res.writeHead(404).end());
  assert.equal(await comprobar(url, null, PRISA), 404);
});

test('resolve-e2e: el proceso real enmascara antes de escribir la URL secreta', async (t) => {
  const url = await servidor(t, (_, res) => res.writeHead(200).end());
  const salida = join(carpeta(t, {}), 'salida');
  const script = fileURLToPath(new URL('../scripts/resolve-e2e.mjs', import.meta.url));
  const { spawn } = await import('node:child_process');
  const hijo = spawn(process.execPath, [script], { env: { PATH: process.env.PATH, GITHUB_ACTIONS: 'true', GITHUB_OUTPUT: salida, URL_SECRETA: url, E2E_LOGIN_USER: 'usuaria-x', E2E_LOGIN_PASSWORD: 'clave-x' } });
  let log = '';
  hijo.stdout.on('data', (d) => { log += d; });
  assert.equal(await new Promise((r) => hijo.on('close', r)), 0, log);
  const lineas = log.trim().split('\n');
  const ultimaMascara = lineas.findLastIndex((l) => l.startsWith('::add-mask::'));
  assert.ok(lineas.includes(`::add-mask::${url}`));
  // Lo que no es una orden de máscara va después de todas ellas y no nombra las credenciales.
  assert.ok(lineas.slice(0, ultimaMascara + 1).every((l) => l.startsWith('::add-mask::')));
  assert.doesNotMatch(lineas.slice(ultimaMascara + 1).join('\n'), /usuaria-x|clave-x/);
  assert.equal(readFileSync(salida, 'utf8'), `url=${url}\nsecretos=true\n`);
});

test('resolve-e2e: sin URL sale con error, y con permiso avisa y deja la salida vacía', (t) => {
  const script = fileURLToPath(new URL('../scripts/resolve-e2e.mjs', import.meta.url));
  const correr = (extra) => spawnSync(process.execPath, [script], { encoding: 'utf8', env: { PATH: process.env.PATH, GITHUB_ACTIONS: 'true', ...extra } });
  const mal = correr({});
  assert.equal(mal.status, 1);
  assert.match(mal.stdout, /^::error::.*E2E_BASE_URL/m);
  const salida = join(carpeta(t, {}), 'salida');
  const permitido = correr({ PERMITIR_SIN_URL: 'true', GITHUB_OUTPUT: salida });
  assert.equal(permitido.status, 0);
  assert.match(permitido.stdout, /^::warning::/m);
  assert.match(readFileSync(salida, 'utf8'), /^url=$/m);
});
