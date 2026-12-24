#!/usr/bin/env node
// Sirve el build local en segundo plano y espera a que responda. Salida: url
// Orden: start-command, output-dir, carpeta estática detectada, next start, script preview, script start.
// Variables: START_COMMAND, OUTPUT_DIR, PORT, EXEC_PREFIX, PACKAGE_MANAGER, RUNNER_TEMP
import { spawn } from 'node:child_process';
import { existsSync, openSync, readFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { fileURLToPath, pathToFileURL } from 'node:url';
import { error, setOutputs } from './lib/actions.mjs';
import { allDeps, readPackage } from './lib/project.mjs';

export function serveCommand({ dir = '.', startCommand, outputDir, port, exec = 'npx --no-install', manager = 'npm' }) {
  if (startCommand) return startCommand;
  const estatico = (d) => ({ static: d });
  if (outputDir) {
    if (!existsSync(join(dir, outputDir))) throw new Error(`output-dir no existe tras el build: ${outputDir}`);
    return estatico(outputDir);
  }
  const carpeta = ['dist', 'out', 'build'].find((d) => existsSync(join(dir, d, 'index.html')));
  if (carpeta) return estatico(carpeta);
  const pkg = readPackage(dir);
  if (allDeps(pkg).next) return `${exec} next start -p ${port}`;
  const script = ['preview', 'start'].find((s) => pkg?.scripts?.[s]);
  if (script) return `${manager.replace('-berry', '')} run ${script}`;
  throw new Error('No sé cómo servir el build local. Indica start-command o output-dir.');
}

async function main() {
  const e = process.env;
  const port = Number(e.PORT) || 4173;
  const url = `http://localhost:${port}`;
  const orden = serveCommand({ startCommand: e.START_COMMAND, outputDir: e.OUTPUT_DIR, port, exec: e.EXEC_PREFIX, manager: e.PACKAGE_MANAGER });
  const serve = fileURLToPath(new URL('../tools/web/node_modules/.bin/serve', import.meta.url));
  const [cmd, args] = orden.static ? [serve, ['--no-clipboard', '-l', String(port), orden.static]] : ['bash', ['-c', orden]];
  console.log(orden.static ? `Sirviendo la carpeta ${orden.static} en ${url}` : `${orden} (${url})`);
  const registro = join(e.RUNNER_TEMP, 'servidor.log');
  const fd = openSync(registro, 'w');
  const hijo = spawn(cmd, args, { detached: true, stdio: ['ignore', fd, fd], env: { ...e, PORT: String(port) } });
  let muerto = false;
  hijo.on('exit', () => { muerto = true; });
  hijo.on('error', () => { muerto = true; });
  for (let i = 0; i < 90 && !muerto; i += 1) {
    try {
      const r = await fetch(url, { redirect: 'manual', signal: AbortSignal.timeout(10_000) });
      await r.body?.cancel();
      hijo.unref();
      return setOutputs({ url });
    } catch {
      await esperar(1000);
    }
  }
  console.log(readFileSync(registro, 'utf8').slice(-4000));
  throw new Error(`El servidor local no responde en ${url}. Si usa otro puerto, léelo de la variable PORT o cambia el input port.`);
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}
