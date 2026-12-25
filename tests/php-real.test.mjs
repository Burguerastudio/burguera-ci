// Con PHP y PHP_CodeSniffer de verdad: demuestra que un fallo de sintaxis o de estilo hace caer el check.
// Donde no estén instalados se omite, salvo con EXIGIR_PHP=true, que es como lo ejecuta el self-test.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { mkdirSync, mkdtempSync, realpathSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const hay = (cmd) => spawnSync(cmd, ['--version']).status === 0;
const exigir = process.env.EXIGIR_PHP === 'true';
const conPhp = { skip: !exigir && !hay('php') && 'no hay php' };
const conPhpcs = { skip: !exigir && !(hay('php') && hay('phpcs')) && 'no hay phpcs' };

const BIEN = '<?php\n\ndeclare(strict_types=1);\n\nnamespace Ejemplo;\n\nfunction suma(int $a, int $b): int\n{\n    return $a + $b;\n}\n';
const SIN_LLAVE = '<?php\n\nfunction rota(\n{\n';
const FEO = '<?php\n\nnamespace Ejemplo;\n\nfunction fea($a){ return $a; }\n';
const NORMA = '<?xml version="1.0"?>\n<ruleset name="Propia"><file>src</file><rule ref="Generic.PHP.LowerCaseConstant"/></ruleset>\n';

const repo = (t, files) => {
  const root = realpathSync(mkdtempSync(join(tmpdir(), 'real-')));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), c);
  }
  execFileSync('git', ['init', '-q'], { cwd: root });
  execFileSync('git', ['add', '-Af'], { cwd: root });
  return (script, env = {}, carpeta = '.') => {
    const ruta = fileURLToPath(new URL(`../scripts/${script}`, import.meta.url));
    const r = spawnSync(process.execPath, [ruta, carpeta], { cwd: root, encoding: 'utf8', env: { ...process.env, GITHUB_ACTIONS: 'true', GITHUB_WORKSPACE: root, GITHUB_STEP_SUMMARY: '', ...env } });
    return { status: r.status, log: r.stdout + r.stderr };
  };
};

test('sintaxis: un proyecto correcto pasa y no mira vendor', conPhp, (t) => {
  const r = repo(t, { 'src/a.php': BIEN, 'con espacio/b.php': BIEN, 'mod/vendor/x/c.php': SIN_LLAVE })('check-php-syntax.mjs');
  assert.equal(r.status, 0, r.log);
  assert.match(r.log, /2 archivos revisados, 0 con errores/);
});

test('sintaxis: un archivo roto hace fallar el check, con archivo y línea', conPhp, (t) => {
  const r = repo(t, { 'src/a.php': BIEN, 'src/rota.php': SIN_LLAVE })('check-php-syntax.mjs');
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /^::error file=src\/rota\.php,line=4::Parse error: /m);
});

test('sintaxis: una carpeta sin PHP falla en vez de dar un verde vacío', conPhp, (t) => {
  const r = repo(t, { 'a.txt': '' })('check-php-syntax.mjs');
  assert.equal(r.status, 1);
  assert.match(r.log, /lint-directory/);
});

test('estilo: PSR-12 por defecto; lo correcto pasa y lo feo falla', conPhpcs, (t) => {
  assert.equal(repo(t, { 'a.php': BIEN })('run-phpcs.mjs').status, 0);
  const mal = repo(t, { 'a.php': BIEN, 'fea.php': FEO })('run-phpcs.mjs');
  assert.equal(mal.status, 1, mal.log);
  assert.match(mal.log, /^::error::El estilo de PHP no pasa/m);
});

test('estilo: las exclusiones quitan el archivo de la revisión', conPhpcs, (t) => {
  const r = repo(t, { 'a.php': BIEN, 'viejo/fea.php': FEO })('run-phpcs.mjs', { EXCLUIR: '*/viejo/*' });
  assert.equal(r.status, 0, r.log);
});

test('estilo: manda la configuración del repo, con sus archivos', conPhpcs, (t) => {
  // "fea" no cumple PSR-12, pero la norma propia solo pide constantes en minúscula y solo mira src.
  const files = { 'phpcs.xml': NORMA, 'src/fea.php': FEO, 'fuera.php': '<?php\n$a = TRUE;\n' };
  const bien = repo(t, files)('run-phpcs.mjs', {}, 'src');
  assert.equal(bien.status, 0, bien.log);
  assert.match(bien.log, /Configuración del repo: phpcs\.xml/);
  const mal = repo(t, { ...files, 'src/mal.php': '<?php\n$a = TRUE;\n' })('run-phpcs.mjs');
  assert.equal(mal.status, 1, mal.log);
});

test('estilo: los avisos solo bloquean si se pide', conPhpcs, (t) => {
  const correr = repo(t, { 'a.php': `${BIEN}\n// ${'larga '.repeat(25)}fin\n` });
  assert.equal(correr('run-phpcs.mjs').status, 0);
  assert.equal(correr('run-phpcs.mjs', { AVISOS_FALLAN: 'true' }).status, 1);
});

test('estilo: un estándar que no existe no se confunde con un fallo de estilo', conPhpcs, (t) => {
  const r = repo(t, { 'a.php': BIEN })('run-phpcs.mjs', { ESTANDAR: 'NoExiste' });
  assert.equal(r.status, 1);
  assert.match(r.log, /no ha podido ejecutarse/);
});

const preparar = (env) => {
  const ruta = fileURLToPath(new URL('../scripts/prepare-database.php', import.meta.url));
  const r = spawnSync('php', [ruta], { encoding: 'utf8', env: { PATH: process.env.PATH, BASE_ESPERA: '1', BASE_PUERTO: '1', BASE_USUARIO: 'u', BASE_CLAVE: 'c', BASE_NOMBRE: 'pruebas', ...env } });
  return { status: r.status, log: r.stdout + r.stderr };
};

test('base de datos: un nombre de base o de variable raro se rechaza antes de conectar', conPhp, () => {
  for (const env of [{ BASE_NOMBRE: 'a`b' }, { VAR_HOST: 'A B' }, { VAR_CLAVE: 'X\nY' }, { BASE_CLAVE: 'a\nPATH=/x' }]) {
    const r = preparar(env);
    assert.equal(r.status, 1, r.log);
    assert.match(r.log, /^::error::.*database-/m);
  }
});

test('base de datos: si no arranca, lo dice', conPhp, () => {
  const r = preparar({});
  assert.equal(r.status, 1, r.log);
  assert.match(r.log, /^::error::La base de datos no responde/m);
});
