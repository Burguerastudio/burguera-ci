#!/usr/bin/env node
// Auditoría de dependencias con el gestor del proyecto. Se ejecuta en la carpeta del lockfile.
// Variables: MANAGER, AUDIT_LEVEL (low|moderate|high|critical), OMIT_DEV
import { spawnSync } from 'node:child_process';
import { error } from './lib/actions.mjs';

const { MANAGER = 'npm', AUDIT_LEVEL: nivel = 'high', OMIT_DEV = 'false' } = process.env;
// Yarn clásico no falla por nivel: devuelve una máscara de bits con las gravedades encontradas.
const BITS_YARN = { low: 2, moderate: 4, high: 8, critical: 16 };
if (!(nivel in BITS_YARN)) {
  error(`audit-level no válido: ${nivel}. Usa low, moderate, high o critical.`);
  process.exit(1);
}
const sinDev = OMIT_DEV === 'true';
const COMANDOS = {
  npm: ['npm', 'audit', `--audit-level=${nivel}`, ...(sinDev ? ['--omit=dev'] : [])],
  pnpm: ['pnpm', 'audit', `--audit-level=${nivel}`, ...(sinDev ? ['--prod'] : [])],
  yarn: ['yarn', 'audit', '--level', nivel, ...(sinDev ? ['--groups', 'dependencies'] : [])],
  'yarn-berry': ['yarn', 'npm', 'audit', '--all', '--recursive', '--severity', nivel, ...(sinDev ? ['--environment', 'production'] : [])],
  bun: ['bun', 'audit', `--audit-level=${nivel}`, ...(sinDev ? ['--prod'] : [])],
};
const [cmd, ...args] = COMANDOS[MANAGER];
console.log([cmd, ...args].join(' '));
const estado = spawnSync(cmd, args, { stdio: 'inherit' }).status ?? 1;
const falla = MANAGER === 'yarn' ? estado === 1 || estado >= BITS_YARN[nivel] : estado !== 0;
if (falla) error(`La auditoría de dependencias no pasa (nivel ${nivel} o superior, o error del gestor). Mira el detalle en el log.`);
process.exit(falla ? 1 : 0);
