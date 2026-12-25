#!/usr/bin/env node
// Complejidad ciclomática con la regla "complexity" de ESLint, igual para todos los repos.
// ESLint y el parser de TypeScript salen de tools/calidad, fijados con lockfile: no añade dependencias
// al proyecto ni depende de su configuración de ESLint.
// Uso: MAX_COMPLEXITY=15 node check-complexity.mjs [carpeta]   (antes: npm ci --prefix tools/calidad)
// Con línea base (specs/complexity-baseline.md), con las rutas relativas a la carpeta:
//   LINEA_BASE=ruta.json            las funciones de la lista pueden pasar del máximo, pero no subir.
//   COMPARAR_CON=HEAD^1             commit cuya línea base no puede superar la actual.
//   ESCRIBIR_LINEA_BASE=ruta.json   escribe la foto de hoy y termina, sin comprobar nada.
import { execFileSync } from 'node:child_process';
import { existsSync, mkdirSync, readFileSync, writeFileSync } from 'node:fs';
import { createRequire } from 'node:module';
import { dirname, join, relative, resolve } from 'node:path';
import { error, notice, resumen, warning } from './lib/actions.mjs';
import { agrupar, compararBases, compararMedida, interpretar, leerDeCommit, leerMensaje, serializar } from './lib/linea-base.mjs';

const EXTENSIONES = /\.(?:[cm]?[jt]s|[jt]sx)$/;
const IGNORADOS = /(^|\/)(node_modules|dist|build|out|coverage|vendor|public|\.next|\.astro|\.vercel|generated|__generated__)\/|\.min\.[cm]?js$|\.d\.[cm]?ts$/;

const carpeta = resolve(process.argv[2] || '.');
const max = Number(process.env.MAX_COMPLEXITY || 15);
const rutaEscribir = process.env.ESCRIBIR_LINEA_BASE?.trim();
const rutaBase = process.env.LINEA_BASE?.trim();
const conLineaBase = Boolean(rutaEscribir || rutaBase);
const paraAnotar = (ruta) => relative(process.env.GITHUB_WORKSPACE || carpeta, resolve(carpeta, ruta));

if (!Number.isInteger(max) || max < 1) {
  error(`max-complexity debe ser un entero positivo, no "${process.env.MAX_COMPLEXITY}".`);
  process.exit(1);
}
const lineaBase = rutaBase && !rutaEscribir ? cargarLineaBase() : null;

const archivos = execFileSync('git', ['ls-files', '-z'], { cwd: carpeta, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0')
  .filter((f) => EXTENSIONES.test(f) && !IGNORADOS.test(f) && existsSync(join(carpeta, f)));
if (!archivos.length && !conLineaBase) {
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
    // Con línea base, los comentarios de ESLint no cuentan: ni eslint-disable, que dejaría la función en
    // suppressedMessages, ni "eslint complexity: off", que no dejaría rastro.
    linterOptions: { reportUnusedDisableDirectives: 'off', noInlineConfig: conLineaBase },
    rules: { complexity: ['error', { max }] },
  }],
});

let excesos = 0;
const medidas = [];
const sinAnalizar = new Set();
// Con una lista vacía, ESLint mediría la carpeta entera.
for (const { filePath, messages } of archivos.length ? await eslint.lintFiles(archivos) : []) {
  const file = paraAnotar(filePath);
  const archivo = relative(carpeta, filePath);
  for (const m of messages) {
    if (m.ruleId === 'complexity') {
      excesos += 1;
      if (conLineaBase) medidas.push({ archivo, linea: m.line, ...leerMensaje(m.message) });
      else error(m.message, { file, line: m.line });
    } else if (m.fatal) {
      sinAnalizar.add(archivo);
      warning(`No se ha podido analizar: ${m.message}`, { file, line: m.line });
    }
    // El resto son directivas de reglas del proyecto que aquí no existen: no cuentan.
  }
}

if (rutaEscribir) escribirLineaBase();
const fallos = lineaBase ? comprobarLineaBase() : excesos;
const texto = `Complejidad ciclomática: ${archivos.length} archivos medidos, ${excesos} funciones por encima de ${max}${lineaBase ? `, ${fallos} fallos respecto a la línea base` : ''}.`;
console.log(texto);
resumen(texto);
process.exit(fallos ? 1 : 0);

function cargarLineaBase() {
  const ruta = resolve(carpeta, rutaBase);
  if (!existsSync(ruta)) {
    error(`No existe la línea base ${rutaBase} (se busca en ${carpeta}). Se genera con ESCRIBIR_LINEA_BASE=${rutaBase}.`);
    process.exit(1);
  }
  try {
    const base = interpretar(readFileSync(ruta, 'utf8'));
    if (base.max !== max) throw new Error(`El "max" de la línea base es ${base.max} y max-complexity es ${max}: tienen que coincidir.`);
    return base;
  } catch (e) {
    error(e.message, { file: paraAnotar(rutaBase) });
    process.exit(1);
  }
}

function escribirLineaBase() {
  const ruta = resolve(carpeta, rutaEscribir);
  mkdirSync(dirname(ruta), { recursive: true });
  writeFileSync(ruta, serializar(max, agrupar(medidas)));
  console.log(`Línea base escrita en ${rutaEscribir}: ${medidas.length} funciones por encima de ${max}.`);
  process.exit(0);
}

function comprobarLineaBase() {
  const json = { file: paraAnotar(rutaBase) };
  const { fallos: subidas, avisos } = compararMedida(agrupar(medidas), lineaBase, sinAnalizar);
  for (const { archivo, linea, mensaje } of subidas) error(mensaje, { file: paraAnotar(archivo), line: linea });
  for (const { archivo, linea, mensaje } of avisos) warning(mensaje, archivo ? { file: paraAnotar(archivo), line: linea } : json);
  const crecimientos = crecimientoDeLaLista(json);
  for (const mensaje of crecimientos) error(mensaje, json);
  return subidas.length + crecimientos.length;
}

function crecimientoDeLaLista(json) {
  const { texto: anterior, noExistia, motivo } = leerDeCommit(carpeta, process.env.COMPARAR_CON?.trim(), relative(carpeta, resolve(carpeta, rutaBase)));
  if (noExistia) {
    notice('La línea base no existía en la rama base: se acepta como punto de partida.', json);
    return [];
  }
  if (motivo) {
    warning(`No se ha comprobado que la línea base no crezca: ${motivo}.`, json);
    return [];
  }
  try {
    return compararBases(lineaBase, interpretar(anterior));
  } catch (e) {
    warning(`No se ha comprobado que la línea base no crezca, porque la de la rama base no vale: ${e.message}`, json);
    return [];
  }
}
