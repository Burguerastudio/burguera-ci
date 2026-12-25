#!/usr/bin/env node
// Encuentra la configuración de Playwright y la carpeta del package.json desde la que se instala y se ejecuta.
// Variables: PLAYWRIGHT_CONFIG (archivo o carpeta, desde la raíz del repo), WORKING_DIRECTORY, PERMITIR_SIN_CONFIG
// Salidas: found, directory (desde la raíz del repo) y config (desde directory).
import { existsSync, readFileSync, readdirSync, statSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { error, setOutputs, warning } from './lib/actions.mjs';
import { dentroDelRepo } from './lib/project.mjs';

function localizar(root, config, workingDirectory) {
  const ruta = config ? dentroDelRepo(root, config, 'playwright-config') : dentroDelRepo(root, workingDirectory, 'working-directory');
  if (statSync(ruta).isFile()) return ruta;
  const nombre = readdirSync(ruta).sort().find((f) => /^playwright\.config\.[cm]?[jt]s$/.test(f));
  return nombre ? join(ruta, nombre) : null;
}

export function detectPlaywright({ root = '.', config = '', workingDirectory, allowMissing = false }) {
  const base = resolve(root);
  const archivo = localizar(base, config, workingDirectory);
  if (!archivo) {
    if (allowMissing) return { found: 'false', directory: '', config: '' };
    throw new Error(`No hay playwright.config.* en "${config || workingDirectory || '.'}". Indica el archivo o su carpeta con playwright-config, o usa allow-missing-playwright: true mientras se escriben los tests.`);
  }
  let dir = dirname(archivo);
  while (!existsSync(join(dir, 'package.json'))) {
    if (dir === base) throw new Error(`No hay package.json junto a ${relative(base, archivo)} ni en las carpetas de encima: no se puede instalar Playwright.`);
    dir = dirname(dir);
  }
  return { found: 'true', directory: relative(base, dir) || '.', config: relative(dir, archivo) };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const e = process.env;
  try {
    const d = detectPlaywright({ config: e.PLAYWRIGHT_CONFIG, workingDirectory: e.WORKING_DIRECTORY, allowMissing: e.PERMITIR_SIN_CONFIG === 'true' });
    setOutputs(d);
    if (d.found === 'false') {
      warning('No hay playwright.config.*. Se permite por allow-missing-playwright.');
    } else if (!/BASE_URL/.test(readFileSync(join(d.directory, d.config), 'utf8'))) {
      warning('La configuración no lee PLAYWRIGHT_BASE_URL: los tests podrían no estar probando la URL indicada.', { file: join(d.directory, d.config) });
    }
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}
