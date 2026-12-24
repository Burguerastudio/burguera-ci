import assert from 'node:assert/strict';
import { mkdirSync, mkdtempSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join } from 'node:path';
import { test } from 'node:test';
import { detectProject } from '../scripts/detect-project.mjs';

const proyecto = (t, files) => {
  const root = mkdtempSync(join(tmpdir(), 'det-'));
  t.after(() => rmSync(root, { recursive: true, force: true }));
  for (const [f, c] of Object.entries(files)) {
    mkdirSync(dirname(join(root, f)), { recursive: true });
    writeFileSync(join(root, f), typeof c === 'string' ? c : JSON.stringify(c));
  }
  return (inputs = {}) => detectProject({ root, ...inputs });
};

test('gestor según lockfile', (t) => {
  const casos = [
    ['pnpm-lock.yaml', "lockfileVersion: '9.0'", 'pnpm', 'pnpm install --frozen-lockfile'],
    ['package-lock.json', '{}', 'npm', 'npm ci'],
    ['yarn.lock', '# yarn lockfile v1', 'yarn', 'yarn install --frozen-lockfile'],
    ['yarn.lock', '__metadata:\n  version: 8', 'yarn-berry', 'yarn install --immutable'],
    ['bun.lock', '{}', 'bun', 'bun install --frozen-lockfile'],
    ['bun.lockb', '', 'bun', 'bun install --frozen-lockfile'],
  ];
  for (const [lock, contenido, pm, install] of casos) {
    const d = proyecto(t, { 'package.json': {}, [lock]: contenido })();
    assert.equal(d['package-manager'], pm);
    assert.equal(d['install-command'], install);
  }
});

test('pnpm: versión del lockfile solo si no hay campo packageManager', (t) => {
  assert.equal(proyecto(t, { 'package.json': {}, 'pnpm-lock.yaml': "lockfileVersion: '9.0'" })()['pnpm-version'], '10');
  assert.equal(proyecto(t, { 'package.json': {}, 'pnpm-lock.yaml': "lockfileVersion: '6.0'" })()['pnpm-version'], '8');
  assert.equal(proyecto(t, { 'package.json': { packageManager: 'pnpm@10.1.0' }, 'pnpm-lock.yaml': "lockfileVersion: '9.0'" })()['pnpm-version'], '');
});

test('monorepo: encuentra el lockfile en la raíz', (t) => {
  const d = proyecto(t, { 'package.json': {}, 'package-lock.json': '{}', 'apps/web/package.json': {} })({ workingDirectory: 'apps/web' });
  assert.equal(d['install-directory'], '.');
  assert.equal(d.lockfile, 'package-lock.json');
});

test('dependencias sin lockfile: error claro', (t) => {
  assert.throws(() => proyecto(t, { 'package.json': { dependencies: { a: '1' } } })(), /lockfile/);
  assert.equal(proyecto(t, { 'package.json': { dependencies: { a: '1' } } })({ installCommand: 'npm i' })['install-command'], 'npm i');
});

test('directorio de trabajo fuera del repo: error', (t) => {
  assert.throws(() => proyecto(t, { 'package.json': {} })({ workingDirectory: '../..' }), /working-directory/);
});

test('repo sin package.json', (t) => {
  assert.equal(proyecto(t, { 'a.php': '' })()['has-package'], 'false');
});

test('typecheck, lint y build: input, script, detección o nada', (t) => {
  const base = { 'package-lock.json': '{}' };
  const s = proyecto(t, { ...base, 'package.json': { scripts: { 'type-check': 'x', lint: 'x', build: 'x' } } })();
  assert.deepEqual([s['typecheck-command'], s['lint-command'], s['build-command']], ['npm run type-check', 'npm run lint', 'npm run build']);
  const i = proyecto(t, { ...base, 'package.json': { scripts: { lint: 'x' } } })({ lintCommand: 'mi-lint' });
  assert.equal(i['lint-command'], 'mi-lint');
  const ts = proyecto(t, { ...base, 'package.json': {}, 'tsconfig.json': '{}', 'eslint.config.mjs': '' })();
  assert.equal(ts['typecheck-command'], 'tsc');
  assert.equal(ts['lint-command'], 'npx --no-install eslint .');
  const astro = proyecto(t, { ...base, 'package.json': { devDependencies: { '@astrojs/check': '1' } }, 'tsconfig.json': '{}' })();
  assert.equal(astro['typecheck-command'], 'npx --no-install astro check');
  const nada = proyecto(t, { ...base, 'package.json': {} })();
  assert.deepEqual([nada['typecheck-command'], nada['lint-command'], nada['build-command']], ['', '', '']);
});

test('un gestor desconocido es un error', (t) => {
  assert.throws(() => proyecto(t, { 'package.json': {}, 'package-lock.json': '{}' })({ packageManager: 'npm\nx=1' }), /package-manager/);
});
