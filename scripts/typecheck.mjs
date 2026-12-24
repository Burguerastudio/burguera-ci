#!/usr/bin/env node
// Comprobación de tipos cuando el proyecto tiene tsconfig.json pero no un script typecheck.
// Se ejecuta en la carpeta del proyecto, con las dependencias ya instaladas.
import { spawnSync } from 'node:child_process';
import { existsSync, readFileSync } from 'node:fs';
import { warning } from './lib/actions.mjs';

const TYPESCRIPT_DE_RESERVA = 'typescript@5.9.3';
const ejecutar = (cmd, args) => spawnSync(cmd, args, { stdio: 'inherit' }).status ?? 1;

const pkg = existsSync('package.json') ? JSON.parse(readFileSync('package.json', 'utf8')) : {};
const deps = { ...pkg.dependencies, ...pkg.devDependencies };
const tsconfig = readFileSync('tsconfig.json', 'utf8');

// Next y Astro generan tipos que no están en git. Si el comando no existe en su versión, seguimos.
if (deps.next && ejecutar('npx', ['--no-install', 'next', 'typegen']) !== 0) warning('next typegen no disponible; se sigue sin él.');
if (deps.astro && ejecutar('npx', ['--no-install', 'astro', 'sync']) !== 0) warning('astro sync ha fallado; se sigue sin él.');

const local = existsSync('node_modules/.bin/tsc')
  || spawnSync('npx', ['--no-install', 'tsc', '--version'], { stdio: 'ignore' }).status === 0;
// Nunca "npx tsc" a secas: el paquete llamado tsc no es TypeScript.
const base = local ? ['--no-install', 'tsc'] : ['-y', '-p', TYPESCRIPT_DE_RESERVA, 'tsc'];
if (!local) warning(`El proyecto no declara typescript; se usa ${TYPESCRIPT_DE_RESERVA}.`);

let args;
if (/"references"\s*:/.test(tsconfig)) {
  // Con references, "tsc --noEmit" no mira los proyectos hijos: hace falta -b, que no admite --strict.
  if (!/"strict"\s*:\s*true/.test(tsconfig)) warning('tsconfig.json usa references: comprueba que cada proyecto hijo tenga "strict": true.');
  args = ['-b', '--noEmit'];
} else {
  args = ['--noEmit', '--strict', '-p', 'tsconfig.json'];
}
console.log(`npx ${[...base, ...args].join(' ')}`);
process.exit(ejecutar('npx', [...base, ...args]));
