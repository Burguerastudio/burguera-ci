// Lectura de ficheros de proyecto. Sin dependencias.
import { existsSync, readFileSync } from 'node:fs';
import { join, relative, resolve } from 'node:path';

export const readPackage = (dir) => {
  const f = join(dir, 'package.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};

export const allDeps = (pkg) => ({ ...pkg?.dependencies, ...pkg?.devDependencies });

// Ruta absoluta de algo que tiene que existir dentro del repo. "input" es el nombre con el que se explica el error.
export function dentroDelRepo(root, ruta, input) {
  const destino = resolve(root, ruta || '.');
  if (relative(resolve(root), destino).startsWith('..') || !existsSync(destino)) throw new Error(`${input} no existe dentro del repo: ${ruta}`);
  return destino;
}
