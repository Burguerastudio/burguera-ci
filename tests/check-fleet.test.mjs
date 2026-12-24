import assert from 'node:assert/strict';
import { test } from 'node:test';
import { callsCi, classify, hasPlaywright, hasSentry, toMarkdown } from '../scripts/check-fleet.mjs';

const ok = { ci: true, protection: true, antiSlop: true, playwright: true, sentry: true, branches: 1 };

test('semáforo', () => {
  assert.equal(classify(ok, 5), 'verde');
  assert.equal(classify({ ...ok, sentry: false }, 5), 'amarillo');
  assert.equal(classify({ ...ok, branches: 6 }, 5), 'amarillo');
  assert.equal(classify({ ...ok, ci: false }, 5), 'amarillo');
  assert.equal(classify({ ...ok, ci: false, protection: false }, 5), 'rojo');
  assert.equal(classify({ ...ok, ci: false, protection: null }, 5), 'rojo');
});

test('llamada a burguera-ci: no vale en un comentario', () => {
  const uses = 'uses: Burguerastudio/burguera-ci/.github/workflows/ci-common.yml@main';
  assert.equal(callsCi(`jobs:\n  ci:\n    ${uses}`, 'Burguerastudio'), true);
  assert.equal(callsCi(`jobs:\n  ci:\n    # ${uses}`, 'Burguerastudio'), false);
  assert.equal(callsCi('uses: actions/checkout@v4', 'Burguerastudio'), false);
});

test('playwright: configuración o specs en e2e/ o tests/', () => {
  assert.equal(hasPlaywright(['playwright.config.ts']), true);
  assert.equal(hasPlaywright(['apps/web/playwright.config.mjs']), true);
  assert.equal(hasPlaywright(['e2e/a.spec.ts']), true);
  assert.equal(hasPlaywright(['src/a.test.ts', 'docs/e2e.md']), false);
});

test('sentry en dependencies o devDependencies', () => {
  assert.equal(hasSentry({ dependencies: { '@sentry/nextjs': '1' } }), true);
  assert.equal(hasSentry({ devDependencies: { '@sentry/cli': '1' } }), true);
  assert.equal(hasSentry({ dependencies: { sentry: '1' } }), false);
});

test('markdown: recuento y barras escapadas', () => {
  const md = toMarkdown({ owner: 'o', generatedAt: 'hoy', maxBranches: 5, counts: { verde: 1, amarillo: 0, rojo: 0, error: 0 }, repos: [{ name: 'a|b', status: 'verde', checks: ok, notes: [] }] });
  assert.match(md, /Verde: 1/);
  assert.match(md, /a\\\|b/);
});
