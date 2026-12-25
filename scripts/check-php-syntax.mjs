#!/usr/bin/env node
// Sintaxis de PHP: "php -l" en todos los .php versionados, menos vendor y node_modules.
// Uso: node check-php-syntax.mjs [carpeta]
import { execFile, execFileSync } from 'node:child_process';
import { existsSync } from 'node:fs';
import { availableParallelism } from 'node:os';
import { join, relative, resolve } from 'node:path';
import { pathToFileURL } from 'node:url';
import { promisify } from 'node:util';
import { error, resumen, warning } from './lib/actions.mjs';

export const esRevisable = (ruta) => /\.php$/i.test(ruta) && !/(^|\/)(vendor|node_modules)\//.test(ruta);

export const archivosPhp = (carpeta) => execFileSync('git', ['ls-files', '-z'], { cwd: carpeta, encoding: 'utf8', maxBuffer: 64 * 1024 * 1024 })
  .split('\0')
  .filter((f) => esRevisable(f) && existsSync(join(carpeta, f)));

// Líneas como "Parse error: lo que pasa in /ruta/archivo.php on line 7".
export function leerSalidaPhp(texto) {
  return [...texto.matchAll(/^((?:PHP )?(Parse error|Fatal error|Warning|Deprecated|Notice|Strict Standards): .*) in .+ on line (\d+)$/gm)]
    .map(([, mensaje, tipo, linea]) => ({ grave: /error/.test(tipo), mensaje, line: Number(linea) }));
}

async function revisar(carpeta, archivo) {
  // Los errores, por la salida estándar y una sola vez, sea cual sea el php.ini.
  const args = ['-d', 'display_errors=1', '-d', 'log_errors=0', '-d', 'html_errors=0', '-l', archivo];
  try {
    const { stdout } = await promisify(execFile)('php', args, { cwd: carpeta });
    return { ok: true, avisos: leerSalidaPhp(stdout) };
  } catch (e) {
    if (e.code === 'ENOENT') throw new Error('No se encuentra php en el PATH.');
    const avisos = leerSalidaPhp(e.stdout ?? '');
    return { ok: false, avisos: avisos.some((a) => a.grave) ? avisos : [{ grave: true, mensaje: (e.stdout || e.message).trim() }] };
  }
}

async function main() {
  const carpeta = resolve(process.argv[2] || '.');
  const archivos = archivosPhp(carpeta);
  // Una carpeta mal escrita no puede dar un verde que no ha mirado nada.
  if (!archivos.length) throw new Error('No hay ningún .php versionado en la carpeta. Revisa lint-directory.');
  const pendientes = [...archivos];
  let rotos = 0;
  await Promise.all(Array.from({ length: availableParallelism() }, async () => {
    while (pendientes.length) {
      const archivo = pendientes.shift();
      const { ok, avisos } = await revisar(carpeta, archivo);
      if (!ok) rotos += 1;
      const file = relative(process.env.GITHUB_WORKSPACE || carpeta, join(carpeta, archivo));
      for (const { grave, mensaje, line } of avisos) (grave ? error : warning)(mensaje, { file, line });
    }
  }));
  const texto = `Sintaxis de PHP: ${archivos.length} archivos revisados, ${rotos} con errores.`;
  console.log(texto);
  resumen(texto);
  if (rotos) process.exitCode = 1;
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}
