#!/usr/bin/env node
// Detecta gestor de paquetes, instalación reproducible y comandos del proyecto.
// Prioridad de cada comando: input del workflow, script de package.json, herramienta detectada, vacío.
import { existsSync, readFileSync } from 'node:fs';
import { dirname, join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { error, setOutputs, warning } from './lib/actions.mjs';
import { allDeps, readPackage } from './lib/project.mjs';

const LOCKS = [
  ['pnpm-lock.yaml', 'pnpm'],
  ['yarn.lock', 'yarn'],
  ['package-lock.json', 'npm'],
  ['npm-shrinkwrap.json', 'npm'],
  ['bun.lock', 'bun'],
  ['bun.lockb', 'bun'],
];
const GESTORES = {
  npm: { install: 'npm ci', run: 'npm run', exec: 'npx --no-install' },
  pnpm: { install: 'pnpm install --frozen-lockfile', run: 'pnpm run', exec: 'pnpm exec' },
  yarn: { install: 'yarn install --frozen-lockfile', run: 'yarn run', exec: 'yarn run' },
  'yarn-berry': { install: 'yarn install --immutable', run: 'yarn run', exec: 'yarn exec' },
  bun: { install: 'bun install --frozen-lockfile', run: 'bun run', exec: 'bunx --no-install' },
};
const ESLINT = ['js', 'mjs', 'cjs', 'ts', 'mts', 'cts'].map((x) => `eslint.config.${x}`)
  .concat(['', '.js', '.cjs', '.json', '.yml', '.yaml'].map((x) => `.eslintrc${x}`));

// Busca el lockfile desde el directorio de trabajo hacia la raíz del repo (monorepos).
function buscarLock(root, dir, pm) {
  for (let d = dir; ; d = dirname(d)) {
    const hit = LOCKS.find(([f, g]) => (pm === 'auto' || g === pm) && existsSync(join(d, f)));
    if (hit) return { dir: d, file: join(d, hit[0]), pm: hit[1] };
    if (d === root) return null;
  }
}

function comandoTypecheck(dir, pkg, g) {
  const script = ['typecheck', 'type-check', 'check-types', 'tsc'].find((s) => pkg.scripts?.[s]);
  if (script) return `${g.run} ${script}`;
  if (!existsSync(join(dir, 'tsconfig.json'))) return '';
  // "tsc" es una señal para el workflow: lo ejecuta typecheck.mjs, en modo estricto.
  return allDeps(pkg)['@astrojs/check'] ? `${g.exec} astro check` : 'tsc';
}

function comandoLint(dir, pkg, g) {
  if (pkg.scripts?.lint) return `${g.run} lint`;
  if (ESLINT.some((f) => existsSync(join(dir, f)))) return `${g.exec} eslint .`;
  if (['biome.json', 'biome.jsonc'].some((f) => existsSync(join(dir, f)))) return `${g.exec} biome lint .`;
  return '';
}

export function detectProject(o) {
  const root = resolve(o.root);
  const dir = resolve(root, o.workingDirectory || '.');
  if (relative(root, dir).startsWith('..') || !existsSync(dir)) throw new Error(`working-directory no existe dentro del repo: ${o.workingDirectory}`);
  const pedido = o.packageManager || 'auto';
  if (!['auto', 'npm', 'pnpm', 'yarn', 'bun'].includes(pedido)) throw new Error('package-manager debe ser auto, npm, pnpm, yarn o bun.');

  const pkg = readPackage(dir);
  const vacio = { 'has-package': 'false', 'package-manager': 'npm', 'pnpm-version': '', lockfile: '', 'install-directory': '.', 'cache-manager': '', 'install-command': '', 'exec-prefix': '', 'typecheck-command': o.typecheckCommand ?? '', 'lint-command': o.lintCommand ?? '', 'build-command': o.buildCommand ?? '' };
  if (!pkg) return vacio;

  const lock = buscarLock(root, dir, pedido);
  let pm = lock?.pm ?? (pedido === 'auto' ? 'npm' : pedido);
  if (pm === 'yarn' && lock && /^__metadata:/m.test(readFileSync(lock.file, 'utf8'))) pm = 'yarn-berry';
  const g = GESTORES[pm];
  const conDeps = Object.keys(allDeps(pkg)).length > 0;
  if (!lock && conDeps && !o.installCommand) {
    throw new Error('Hay dependencias pero no hay lockfile en el repo: la instalación no sería reproducible. Sube el lockfile o indica install-command.');
  }
  const raizPkg = lock ? readPackage(lock.dir) : pkg;
  const fijada = (raizPkg ?? pkg).packageManager;
  const formato = pm === 'pnpm' && lock ? readFileSync(lock.file, 'utf8').match(/lockfileVersion:\s*'?(\d+)/)?.[1] : null;

  return {
    ...vacio,
    'has-package': 'true',
    'package-manager': pm,
    'pnpm-version': pm === 'pnpm' && !fijada ? (Number(formato) < 9 ? '8' : '10') : '',
    lockfile: lock ? relative(root, lock.file) : '',
    'install-directory': lock ? relative(root, lock.dir) || '.' : relative(root, dir) || '.',
    // setup-node solo sabe cachear estos tres y necesita un lockfile.
    'cache-manager': lock && pm !== 'bun' ? pm.replace('-berry', '') : '',
    'install-command': o.installCommand || (lock ? g.install : ''),
    'exec-prefix': g.exec,
    'typecheck-command': o.typecheckCommand || comandoTypecheck(dir, pkg, g),
    'lint-command': o.lintCommand || comandoLint(dir, pkg, g),
    'build-command': o.buildCommand || (pkg.scripts?.build ? `${g.run} build` : ''),
  };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const e = process.env;
  try {
    const d = detectProject({
      root: '.',
      workingDirectory: e.WORKING_DIRECTORY,
      packageManager: e.PACKAGE_MANAGER,
      installCommand: e.INSTALL_COMMAND,
      typecheckCommand: e.TYPECHECK_COMMAND,
      lintCommand: e.LINT_COMMAND,
      buildCommand: e.BUILD_COMMAND,
    });
    if (d['has-package'] === 'false') warning('No hay package.json en el directorio de trabajo: se omiten los pasos de Node.');
    setOutputs(d);
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}
