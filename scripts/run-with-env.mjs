#!/usr/bin/env node
// Ejecuta un comando con las variables de BURGUERA_ENV (formato .env), enmascaradas en el log.
// Uso: BURGUERA_ENV="$SECRETO" node run-with-env.mjs "npm run build"
import { spawnSync } from 'node:child_process';
import { parseEnv } from 'node:util';

const comando = process.argv[2];
if (!comando) {
  console.error('Falta el comando a ejecutar.');
  process.exit(2);
}
const { BURGUERA_ENV: bruto = '', ...entorno } = process.env;
const extra = parseEnv(bruto);
if (process.env.GITHUB_ACTIONS === 'true') {
  for (const valor of Object.values(extra)) {
    // Los valores muy cortos (true, 1) no se enmascaran: taparían medio log.
    for (const linea of valor.split('\n')) if (linea.trim().length >= 6) console.log(`::add-mask::${linea.trim()}`);
  }
}
const nombres = Object.keys(extra);
if (nombres.length) console.log(`Variables cargadas desde el secreto: ${nombres.length}`);
const r = spawnSync('bash', ['-eo', 'pipefail', '-c', comando], { stdio: 'inherit', env: { ...entorno, ...extra } });
process.exit(r.status ?? 1);
