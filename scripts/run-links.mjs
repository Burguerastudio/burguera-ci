#!/usr/bin/env node
// Enlaces rotos con lychee en las páginas que ha dejado check-seo.mjs.
// Variables: BASE_URL, SEO_REPORT, LINK_EXCLUDE, VERCEL_BYPASS, RUNNER_TEMP
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync, writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { error, lista } from './lib/actions.mjs';

const toml = JSON.stringify;

export function lycheeConfig({ base, production, secret, exclude = [] }) {
  const { origin, hostname } = new URL(base);
  const lineas = [
    'no_progress = true',
    'max_retries = 3',
    'timeout = 30',
    // 403, 429 y 999: webs externas que rechazan robots pero funcionan en un navegador.
    'accept = ["200..=299", "403", "429", "999"]',
  ];
  if (exclude.length) lineas.push(`exclude = ${toml(exclude)}`);
  // Los enlaces absolutos a producción se prueban en la preview: una página nueva aún no existe en producción.
  if (production) lineas.push(`remap = [${toml(`^${production.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')}(/|$) ${origin}/`)}]`);
  // Cabecera solo para el host de la preview. Con --header iría también a las webs enlazadas.
  if (secret) lineas.push('', `[hosts.${toml(hostname)}]`, `headers = { "x-vercel-protection-bypass" = ${toml(secret)} }`);
  return `${lineas.join('\n')}\n`;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const e = process.env;
  const seo = existsSync(e.SEO_REPORT) ? JSON.parse(readFileSync(e.SEO_REPORT, 'utf8')) : { production: null, pages: [new URL('/', e.BASE_URL).href] };
  const config = join(e.RUNNER_TEMP, 'lychee.toml');
  writeFileSync(config, lycheeConfig({ base: e.BASE_URL, production: seo.production, secret: e.VERCEL_BYPASS, exclude: lista(e.LINK_EXCLUDE) }), { mode: 0o600 });
  console.log(`Revisando enlaces de ${seo.pages.length} páginas.`);
  const { VERCEL_BYPASS, ...env } = e;
  const r = spawnSync('lychee', ['--config', config, '--', ...seo.pages], { stdio: 'inherit', env });
  if (r.status !== 0) {
    error(r.error ? `No se ha podido ejecutar lychee: ${r.error.message}` : 'Hay enlaces rotos. El detalle está en el log.');
    process.exitCode = 1;
  }
}
