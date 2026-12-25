#!/usr/bin/env node
// Decide si hay que instalar con Composer y con qué comando se pasan los tests de PHP.
// Variables: WORKING_DIRECTORY, TESTS_COMMAND, PERMITIR_SIN_TESTS. Salidas: composer, tests-command.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { pathToFileURL } from 'node:url';
import { error, setOutputs, warning } from './lib/actions.mjs';
import { dentroDelRepo } from './lib/project.mjs';

const PHPUNIT = ['phpunit.xml', 'phpunit.xml.dist', 'phpunit.dist.xml'];

export function detectPhp({ root = '.', workingDirectory, testsCommand, allowMissing = false }) {
  const dir = dentroDelRepo(root, workingDirectory, 'working-directory');
  const hay = (f) => existsSync(join(dir, f));

  const composer = hay('composer.json');
  if (composer && !hay('composer.lock')) {
    const json = JSON.parse(readFileSync(join(dir, 'composer.json'), 'utf8'));
    // php y las extensiones no se descargan; un paquete siempre lleva barra.
    const paquetes = Object.keys({ ...json.require, ...json['require-dev'] }).filter((p) => p.includes('/'));
    if (paquetes.length) throw new Error('composer.json pide paquetes pero no hay composer.lock en el repo: la instalación no sería reproducible. Sube el lockfile.');
  }

  // Hasta PHPUnit 12, un filtro mal escrito no ejecuta ningún test y sale en verde si no se pide lo contrario.
  const comando = testsCommand || (PHPUNIT.some(hay) ? 'php vendor/bin/phpunit --fail-on-empty-test-suite' : '');
  if (!comando && !allowMissing) {
    throw new Error('No hay phpunit.xml ni phpunit.xml.dist en el directorio de trabajo. Añade tests, indica tests-command o usa allow-missing-tests: true mientras se escriben.');
  }
  return { composer: String(composer), 'tests-command': comando };
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  const e = process.env;
  try {
    const d = detectPhp({ workingDirectory: e.WORKING_DIRECTORY, testsCommand: e.TESTS_COMMAND, allowMissing: e.PERMITIR_SIN_TESTS === 'true' });
    if (!d['tests-command']) warning('No hay tests de PHP. Se permite por allow-missing-tests.');
    setOutputs(d);
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}
