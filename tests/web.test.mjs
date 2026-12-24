import assert from 'node:assert/strict';
import { existsSync } from 'node:fs';
import { createServer } from 'node:http';
import { isAbsolute, join } from 'node:path';
import { test } from 'node:test';
import { canonicalOf, isWellFormedXml, robotsBlocksAll, sitemapsInRobots } from '../scripts/check-seo.mjs';
import { bypassCookies, toStorageState } from '../scripts/lib/vercel.mjs';
import { pickDeployment, plan } from '../scripts/resolve-url.mjs';
import { lighthouseConfig } from '../scripts/run-lighthouse.mjs';
import { lycheeConfig } from '../scripts/run-links.mjs';

test('robots: solo cuenta el bloqueo total para todos', () => {
  assert.equal(robotsBlocksAll('User-agent: *\nDisallow: /'), true);
  assert.equal(robotsBlocksAll('User-agent: GPTBot\nUser-agent: *\nDisallow: / # todo'), true);
  assert.equal(robotsBlocksAll('User-agent: *\nDisallow: /admin'), false);
  assert.equal(robotsBlocksAll('User-agent: *\nDisallow:'), false);
  assert.equal(robotsBlocksAll('User-agent: GPTBot\nDisallow: /\n\nUser-agent: *\nAllow: /'), false);
  assert.equal(robotsBlocksAll('User-agent: *\nDisallow: /\nAllow: /'), false);
});

test('robots: lee las líneas Sitemap', () => {
  assert.deepEqual(sitemapsInRobots('sitemap: https://example.com/s.xml\nSitemap:https://example.com/b.xml'), ['https://example.com/s.xml', 'https://example.com/b.xml']);
});

test('XML bien formado', () => {
  assert.equal(isWellFormedXml('<?xml version="1.0"?><!-- a --><urlset xmlns="x"><url><loc>https://example.com/?a=1&amp;b=2</loc></url><url/></urlset>'), true);
  assert.equal(isWellFormedXml('<urlset><url></urlset>'), false);
  assert.equal(isWellFormedXml('<urlset><loc>a&b</loc></urlset>'), false);
  assert.equal(isWellFormedXml('<a></a><b></b>'), false);
  assert.equal(isWellFormedXml(''), false);
});

test('canonical: con los atributos en cualquier orden', () => {
  assert.equal(canonicalOf('<link href="https://example.com/" rel="canonical">'), 'https://example.com/');
  assert.equal(canonicalOf("<LINK rel='canonical' href='/x'/>"), '/x');
  assert.equal(canonicalOf('<link rel=canonical href=https://example.com/b>'), 'https://example.com/b');
  assert.equal(canonicalOf('<!-- <link rel="canonical" href="https://example.com/"> -->'), null);
  assert.equal(canonicalOf('<link rel="stylesheet" href="a.css">'), null);
});

test('plan: orden de preferencia de la URL', () => {
  assert.equal(plan({ previewUrl: 'https://a.vercel.app/', waitForVercel: true }).mode, 'given');
  assert.equal(plan({ previewUrl: 'https://a.vercel.app/' }).url, 'https://a.vercel.app');
  assert.equal(plan({ previewUrl: '', waitForVercel: true }).mode, 'vercel');
  assert.equal(plan({ previewUrl: '', waitForVercel: false }).mode, 'local');
  assert.throws(() => plan({ previewUrl: 'ftp://example.com' }), /preview_url/);
});

const dep = (id, environment, state, login = 'vercel[bot]') => ({ id, environment, creator: { login }, statuses: state ? [{ state, environment_url: `https://d${id}.vercel.app` }] : [] });

test('deployment: espera, elige, falla', () => {
  assert.equal(pickDeployment([]).state, 'waiting');
  assert.equal(pickDeployment([dep(1, 'Preview', 'pending')]).state, 'waiting');
  assert.deepEqual(pickDeployment([dep(1, 'Preview', 'success')]), { state: 'ready', url: 'https://d1.vercel.app', environment: 'preview' });
  assert.equal(pickDeployment([dep(1, 'Production', 'success')]).environment, 'production');
  assert.equal(pickDeployment([dep(1, 'Preview', 'failure')]).state, 'failed');
  assert.equal(pickDeployment([dep(2, 'Preview', 'success'), dep(1, 'Preview', 'failure')]).state, 'ready');
  assert.equal(pickDeployment([dep(1, 'github-pages', 'success', 'github-actions[bot]')]).state, 'waiting');
});

test('deployment: con varios proyectos exige elegir', () => {
  const dos = [dep(2, 'Preview – web', 'success'), dep(1, 'Preview – panel', 'success')];
  assert.equal(pickDeployment(dos).state, 'ambiguous');
  assert.equal(pickDeployment(dos, 'panel').url, 'https://d1.vercel.app');
});

test('bypass: cambia el secreto por la cookie sin seguir la redirección', async (t) => {
  const vistas = [];
  const srv = createServer((req, res) => {
    vistas.push(req.url);
    const ok = req.headers['x-vercel-protection-bypass'] === 's3' && req.headers['x-vercel-set-bypass-cookie'] === 'true';
    res.writeHead(ok ? 307 : 401, ok ? { location: '/otra', 'set-cookie': '_vercel_jwt=abc; Path=/; HttpOnly; Secure; SameSite=Lax' } : {}).end();
  }).listen(0, 'localhost');
  t.after(() => srv.close());
  await new Promise((r) => srv.once('listening', r));
  const url = `http://localhost:${srv.address().port}`;
  const cookies = await bypassCookies(url, 's3');
  assert.deepEqual(cookies, [{ name: '_vercel_jwt', value: 'abc', domain: 'localhost', path: '/', expires: -1, httpOnly: true, secure: true, sameSite: 'Lax' }]);
  assert.deepEqual(vistas, ['/']);
  assert.deepEqual(toStorageState(cookies), { cookies, origins: [] });
  await assert.rejects(() => bypassCookies(url, 'incorrecto'), (e) => /bypass/.test(e.message) && !e.message.includes('incorrecto'));
});

test('lychee: el secreto solo se declara para el host de la preview', () => {
  const c = lycheeConfig({ base: 'https://p.vercel.app', production: 'https://example.com', secret: 's3' });
  assert.match(c, /\[hosts\."p\.vercel\.app"\]\nheaders = \{ "x-vercel-protection-bypass" = "s3" \}/);
  assert.equal(c.split('s3').length, 2);
  assert.ok(c.includes(String.raw`remap = ["^https://example\\.com(/|$) https://p.vercel.app/"]`), c);
  assert.doesNotMatch(lycheeConfig({ base: 'https://p.vercel.app', production: null, secret: '' }), /hosts|remap/);
});

test('lighthouse: la ruta del script de cookies es relativa, porque LHCI la une al directorio actual', () => {
  const o = { base: 'https://example.com', paths: ['/'], runs: 1, scores: {}, cookies: true };
  const { puppeteerScript } = lighthouseConfig(o).ci.collect;
  assert.equal(isAbsolute(puppeteerScript), false);
  assert.ok(existsSync(join(process.cwd(), puppeteerScript)));
});

test('lighthouse: umbrales, y sin is-crawlable en previews', () => {
  const o = { base: 'https://example.com', paths: ['/', '/b'], runs: 3, scores: { performance: 80, seo: 90 }, lcp: 2500, cls: 0.1, tbt: 300, environment: 'preview' };
  const c = lighthouseConfig(o).ci;
  assert.deepEqual(c.collect.url, ['https://example.com/', 'https://example.com/b']);
  assert.deepEqual(c.collect.settings.skipAudits, ['is-crawlable']);
  assert.deepEqual(c.assert.assertions['categories:performance'], ['error', { minScore: 0.8, aggregationMethod: 'median' }]);
  assert.deepEqual(c.assert.assertions['largest-contentful-paint'], ['error', { maxNumericValue: 2500, aggregationMethod: 'median' }]);
  assert.equal(c.upload.target, 'filesystem');
  assert.equal(lighthouseConfig({ ...o, environment: 'production' }).ci.collect.settings.skipAudits, undefined);
});
