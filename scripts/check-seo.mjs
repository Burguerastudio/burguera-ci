#!/usr/bin/env node
// SEO básico: robots.txt, sitemap y canonical. Deja en SEO_REPORT las páginas para revisar enlaces.
// Variables: BASE_URL, ENVIRONMENT, SEO_PATHS, ALLOW_ROBOTS_BLOCK, REQUIRE_SITEMAP, MAX_PAGES, SEO_REPORT, VERCEL_BYPASS
import { writeFileSync } from 'node:fs';
import { pathToFileURL } from 'node:url';
import { error, lista, warning } from './lib/actions.mjs';
import { siteFetch } from './lib/vercel.mjs';

const SITEMAPS = ['/sitemap.xml', '/sitemap-index.xml', '/sitemap_index.xml'];

export function robotsBlocksAll(txt) {
  let agentes = [];
  let enReglas = false;
  let bloquea = false;
  let permite = false;
  for (const cruda of txt.split(/\r?\n/)) {
    const m = cruda.replace(/#.*/, '').match(/^\s*(user-agent|allow|disallow)\s*:\s*(.*?)\s*$/i);
    if (!m) continue;
    const [, campo, valor] = m;
    if (campo.toLowerCase() === 'user-agent') {
      if (enReglas) agentes = [];
      enReglas = false;
      agentes.push(valor);
      continue;
    }
    enReglas = true;
    if (!agentes.includes('*') || !['/', '/*'].includes(valor)) continue;
    if (campo.toLowerCase() === 'allow') permite = true;
    else bloquea = true;
  }
  return bloquea && !permite;
}

export const sitemapsInRobots = (txt) => [...txt.matchAll(/^\s*sitemap\s*:\s*(\S+)/gim)].map((m) => m[1]);

// Comprobación de XML bien formado suficiente para sitemaps: etiquetas equilibradas, una raíz y entidades válidas.
export function isWellFormedXml(xml) {
  const limpio = xml.replace(/^\uFEFF/, '').replace(/<!--[\s\S]*?-->|<\?[\s\S]*?\?>|<!\[CDATA\[[\s\S]*?\]\]>|<!DOCTYPE[^>]*>/g, '').trim();
  if (/&(?!(amp|lt|gt|quot|apos|#\d+|#x[\da-f]+);)/i.test(limpio)) return false;
  const pila = [];
  let raices = 0;
  let pos = 0;
  for (const m of limpio.matchAll(/<(\/?)([\w:.-]+)((?:\s+[\w:.-]+\s*=\s*(?:"[^"<]*"|'[^'<]*'))*)\s*(\/?)>/g)) {
    const texto = limpio.slice(pos, m.index);
    if (texto.includes('<') || (!pila.length && texto.trim())) return false;
    pos = m.index + m[0].length;
    if (m[1]) { if (pila.pop() !== m[2]) return false; continue; }
    if (!pila.length) raices += 1;
    if (!m[4]) pila.push(m[2]);
  }
  return raices === 1 && !pila.length && !limpio.slice(pos).trim();
}

export function canonicalOf(html) {
  for (const [tag] of html.replace(/<!--[\s\S]*?-->/g, '').matchAll(/<link\b[^>]*>/gi)) {
    const attr = (n) => {
      const m = tag.match(new RegExp(`\\s${n}\\s*=\\s*(?:"([^"]*)"|'([^']*)'|([^\\s>]+))`, 'i'));
      return m ? m[1] ?? m[2] ?? m[3] : null;
    };
    if (attr('rel')?.toLowerCase().split(/\s+/).includes('canonical')) return attr('href');
  }
  return null;
}

const locs = (xml) => [...xml.matchAll(/<loc>\s*([^<]+?)\s*<\/loc>/g)].map((m) => m[1].replace(/&amp;/g, '&')).filter((u) => URL.canParse(u));
const ruta = (u) => { const x = new URL(u); return x.pathname + x.search; };

async function main() {
  const e = process.env;
  const leer = siteFetch(e.BASE_URL, e.VERCEL_BYPASS);
  const fallos = [];

  // robots.txt
  const robots = await leer('/robots.txt');
  let declarados = [];
  if (robots.status !== 200 || /<html/i.test(robots.body)) fallos.push(`robots.txt no existe (HTTP ${robots.status}).`);
  else {
    declarados = sitemapsInRobots(robots.body).filter((u) => URL.canParse(u, e.BASE_URL)).map((u) => ruta(new URL(u, e.BASE_URL)));
    if (robotsBlocksAll(robots.body) && e.ALLOW_ROBOTS_BLOCK !== 'true') {
      const texto = 'robots.txt bloquea toda la web a los buscadores.';
      if (e.ENVIRONMENT === 'preview') warning(`${texto} En una preview es normal; comprueba que en producción no pase.`);
      else fallos.push(`${texto} Si es a propósito, usa allow-robots-block: true.`);
    }
  }

  // sitemap: los índices se siguen un nivel. Las URL apuntan a producción, así que se prueban en la base.
  const paginas = new Set();
  let encontrado = false;
  for (const candidata of new Set([...declarados, ...(declarados.length ? [] : SITEMAPS)])) {
    const s = await leer(candidata);
    if (s.status !== 200) {
      if (declarados.length) fallos.push(`El sitemap ${candidata}, declarado en robots.txt, responde ${s.status}.`);
      continue;
    }
    encontrado = true;
    const hijos = /<sitemapindex[\s>]/.test(s.body) ? locs(s.body) : [];
    const docs = [[candidata, s]];
    for (const h of hijos.slice(0, 10)) docs.push([ruta(h), await leer(ruta(h))]);
    for (const [r, d] of docs) {
      if (d.status !== 200) fallos.push(`El sitemap ${r} responde ${d.status}.`);
      else if (!isWellFormedXml(d.body) || !/<(urlset|sitemapindex)[\s>]/.test(d.body)) fallos.push(`El sitemap ${r} no es XML válido.`);
      else if (/<urlset[\s>]/.test(d.body)) for (const u of locs(d.body)) paginas.add(ruta(u));
    }
    if (!declarados.length) break;
  }
  if (!encontrado && !declarados.length && e.REQUIRE_SITEMAP !== 'false') fallos.push(`No hay sitemap (probado: ${SITEMAPS.join(', ')}).`);

  // canonical
  let produccion = null;
  const indicadas = lista(e.SEO_PATHS);
  for (const p of indicadas) {
    const r = await leer(p);
    if (r.status !== 200) { fallos.push(`La página ${p} responde ${r.status}.`); continue; }
    const c = canonicalOf(r.body);
    if (!c) fallos.push(`La página ${p} no tiene canonical.`);
    else if (!/^https?:\/\//i.test(c) || !URL.canParse(c)) fallos.push(`El canonical de ${p} no es absoluto: ${c}`);
    else produccion ??= new URL(c).origin;
  }

  const { origin } = new URL(e.BASE_URL);
  const pages = [...new Set([...indicadas, ...paginas])].slice(0, Number(e.MAX_PAGES) || 30).map((p) => new URL(p, origin).href);
  if (e.SEO_REPORT) writeFileSync(e.SEO_REPORT, JSON.stringify({ production: produccion === origin ? null : produccion, pages }));
  console.log(`Páginas en el sitemap: ${paginas.size}. Canonical revisado en: ${indicadas.join(', ')}.`);
  fallos.forEach((f) => error(f));
  if (fallos.length) process.exitCode = 1;
  else console.log('SEO básico correcto.');
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (err) {
    error(`No se ha podido revisar el SEO: ${err.message}`);
    process.exitCode = 1;
  }
}
