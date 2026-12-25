#!/usr/bin/env node
// Estilo de PHP con PHP_CodeSniffer. Manda la configuración del repo; si no hay, el estándar indicado
// sobre los .php versionados.
// Uso: node run-phpcs.mjs [carpeta]   (con phpcs en el PATH)
// Variables: ESTANDAR, EXCLUIR (patrones de --ignore separados por comas), AVISOS_FALLAN
import { spawnSync } from 'node:child_process';
import { existsSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { archivosPhp } from './check-php-syntax.mjs';
import { error } from './lib/actions.mjs';

// El mismo orden en el que los busca PHP_CodeSniffer.
const NOMBRES = ['.phpcs.xml', 'phpcs.xml', '.phpcs.xml.dist', 'phpcs.xml.dist'];

// Busca desde la carpeta hacia arriba, sin salir del repo.
export function buscarNorma(root, carpeta) {
  for (let d = resolve(carpeta); ; d = dirname(d)) {
    const hit = NOMBRES.map((n) => join(d, n)).find((f) => existsSync(f));
    if (hit) return hit;
    if (d === resolve(root) || d === dirname(d)) return null;
  }
}

export function argumentosPhpcs({ norma, declaraArchivos = false, estandar, lista, excluir = '', avisosFallan = false }) {
  const patrones = ['*/vendor/*', '*/node_modules/*', ...excluir.split(/[,\n]/).map((p) => p.trim()).filter(Boolean)];
  return [
    `--standard=${norma ?? estandar}`,
    `--ignore=${patrones.join(',')}`,
    '--extensions=php',
    '-s',
    '--runtime-set', 'ignore_warnings_on_exit', avisosFallan ? '0' : '1',
    ...(norma && declaraArchivos ? [] : [`--file-list=${lista}`]),
  ];
}

function main() {
  const e = process.env;
  const carpeta = resolve(process.argv[2] || '.');
  const root = e.GITHUB_WORKSPACE || carpeta;
  const norma = buscarNorma(root, carpeta);
  const declaraArchivos = norma ? /<file>/.test(readFileSync(norma, 'utf8').replace(/<!--[\s\S]*?-->/g, '')) : false;
  const estandar = e.ESTANDAR || 'PSR12';
  console.log(norma ? `Configuración del repo: ${relative(root, norma)}` : `Sin configuración de PHP_CodeSniffer en el repo: se usa ${estandar}.`);

  const archivos = archivosPhp(carpeta);
  if (!archivos.length && !declaraArchivos) throw new Error('No hay ningún .php versionado en la carpeta. Revisa lint-directory.');
  const tmp = mkdtempSync(join(tmpdir(), 'phpcs-'));
  try {
    const lista = join(tmp, 'archivos.txt');
    writeFileSync(lista, archivos.map((f) => join(carpeta, f)).join('\n'));
    const args = argumentosPhpcs({ norma, declaraArchivos, estandar, lista, excluir: e.EXCLUIR, avisosFallan: e.AVISOS_FALLAN === 'true' });
    const r = spawnSync('phpcs', args, { cwd: carpeta, stdio: ['ignore', 'inherit', 'inherit'] });
    if (r.error) throw new Error(`No se puede ejecutar phpcs: ${r.error.code}.`);
    // 1, 2 y 3 son hallazgos. A partir de 16 no ha llegado a revisar.
    if (r.status >= 16 || r.status === null) throw new Error('PHP_CodeSniffer no ha podido ejecutarse. Mira el motivo en el log.');
    if (r.status) throw new Error('El estilo de PHP no pasa. El detalle está en el log; phpcbf arregla solo lo marcado con [x].');
    console.log('Estilo de PHP correcto.');
  } finally {
    rmSync(tmp, { recursive: true, force: true });
  }
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    main();
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}
