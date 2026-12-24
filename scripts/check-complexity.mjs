#!/usr/bin/env node
// Complejidad ciclomática con la regla "complexity" de ESLint, igual para todos los repos.
// ESLint y el parser de TypeScript salen de tools/calidad, fijados con lockfile: no añade dependencias
// al proyecto ni depende de su configuración de ESLint.
// Uso: MAX_COMPLEXITY=15 node check-complexity.mjs [carpeta]   (antes: npm ci --prefix tools/calidad)
import { execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { createRequire } from 'node:module';
import { join, relative, resolve } from 'node:path';
import { error, resumen, warning } from './lib/actions.mjs';

const EXTENSIONES = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const IGNORADOS = /(^|\/)(node_modules|dist|build|out|coverage|vendor|public|\.next|\.astro|\.vercel|generated|__generated__)\/|\.min\.[cm]?js$|\.d\.[cm]?ts$/;

const carpeta = resolve(process.argv[2] || '.');
const max = Number(process.env.MAX_COMPLEXITY || 15);

if (!Number.isInteger(max) || max < 1) {
  error(`max-complexity debe ser un entero positivo, no "${process.env.MAX_COMPLEXITY}".`);
  process.exit(1);
}

const archivos = execFileSync('git', ['ls-files', '-z'], { cwd: carpeta, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0')
  .filter((f) => EXTENSIONES.test(f) && !IGNORADOS.test(f) && existsSync(join(carpeta, f)));
if (!archivos.length) {
  console.log('No hay archivos JavaScript ni TypeScript que medir.');
  process.exit(0);
}

const cargar = createRequire(new URL('../tools/calidad/package.json', import.meta.url));
const { ESLint } = cargar('eslint');
const { parser } = cargar('typescript-eslint');

const eslint = new ESLint({
  cwd: carpeta,
  overrideConfigFile: true,
  errorOnUnmatchedPattern: false,
  warnIgnored: false,
  overrideConfig: [{
    files: ['**/*.{js,jsx,ts,tsx,mjs,cjs,mts,cts}'],
    languageOptions: { parser, parserOptions: { ecmaFeatures: { jsx: true } } },
    linterOptions: { reportUnusedDisableDirectives: 'off' },
    rules: { complexity: ['error', { max }] },
  }],
});

let excesos = 0;
for (const { filePath, messages } of await eslint.lintFiles(archivos)) {
  const file = relative(process.env.GITHUB_WORKSPACE || carpeta, filePath);
  for (const m of messages) {
    if (m.ruleId === 'complexity') {
      excesos += 1;
      error(m.message, { file, line: m.line });
    } else if (m.fatal) {
      warning(`No se ha podido analizar: ${m.message}`, { file, line: m.line });
    }
    // El resto son directivas de reglas del proyecto que aquí no existen: no cuentan.
  }
}
const texto = `Complejidad ciclomática: ${archivos.length} archivos medidos, ${excesos} funciones por encima de ${max}.`;
console.log(texto);
resumen(texto);
process.exit(excesos ? 1 : 0);
