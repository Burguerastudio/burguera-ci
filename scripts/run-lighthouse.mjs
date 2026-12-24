#!/usr/bin/env node
// Lighthouse CI con umbrales de Core Web Vitals y categorías, o con la configuración propia del repo.
// Los informes se guardan en disco: nunca se suben al almacenamiento público de Lighthouse.
import { spawnSync } from 'node:child_process';
import { writeFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { error, lista } from './lib/actions.mjs';

const aqui = (r) => fileURLToPath(new URL(r, import.meta.url));

export function lighthouseConfig({ base, paths, runs, scores, lcp, cls, tbt, environment, outputDir, cookies }) {
  const median = (o) => ['error', { ...o, aggregationMethod: 'median' }];
  return {
    ci: {
      collect: {
        url: paths.map((p) => new URL(p, base).href),
        numberOfRuns: runs,
        settings: {
          // Con cookies, Chrome lo abre puppeteer y estas opciones van en puppeteerLaunchOptions.
          ...(!cookies && { chromeFlags: '--no-sandbox' }),
          // Vercel marca las previews como noindex: ahí is-crawlable fallaría siempre.
          ...(environment === 'preview' && { skipAudits: ['is-crawlable'] }),
        },
        ...(cookies && { puppeteerScript: relative(process.cwd(), aqui('./lib/lighthouse-cookies.cjs')), puppeteerLaunchOptions: { args: ['--no-sandbox'] } }),
      },
      assert: {
        assertions: {
          ...Object.fromEntries(Object.entries(scores).map(([k, v]) => [`categories:${k}`, median({ minScore: v / 100 })])),
          'largest-contentful-paint': median({ maxNumericValue: lcp }),
          'cumulative-layout-shift': median({ maxNumericValue: cls }),
          // INP solo se mide con usuarios reales; TBT es su equivalente de laboratorio.
          'total-blocking-time': median({ maxNumericValue: tbt }),
        },
      },
      upload: { target: 'filesystem', outputDir },
    },
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const e = process.env;
  const paths = lista(e.LIGHTHOUSE_PATHS);
  const lhci = aqui('../tools/web/node_modules/.bin/lhci');
  let args;
  if (e.LIGHTHOUSE_CONFIG) {
    args = ['autorun', `--config=${resolve(e.LIGHTHOUSE_CONFIG)}`, ...paths.map((p) => `--collect.url=${new URL(p, e.BASE_URL).href}`)];
  } else {
    const config = join(e.RUNNER_TEMP, 'lighthouserc.json');
    writeFileSync(config, JSON.stringify(lighthouseConfig({
      base: e.BASE_URL,
      paths,
      runs: Number(e.RUNS),
      scores: { performance: Number(e.MIN_PERFORMANCE), accessibility: Number(e.MIN_ACCESSIBILITY), 'best-practices': Number(e.MIN_BEST_PRACTICES), seo: Number(e.MIN_SEO) },
      lcp: Number(e.MAX_LCP_MS),
      cls: Number(e.MAX_CLS),
      tbt: Number(e.MAX_TBT_MS),
      environment: e.ENVIRONMENT,
      outputDir: join(e.RUNNER_TEMP, 'lighthouse'),
      cookies: Boolean(e.VERCEL_STORAGE_STATE),
    })));
    args = ['autorun', `--config=${config}`];
  }
  const r = spawnSync(lhci, args, { stdio: 'inherit' });
  if (r.status !== 0) {
    error('Lighthouse no llega a los umbrales o no ha podido ejecutarse. Informe en los artefactos.');
    process.exitCode = 1;
  }
}
