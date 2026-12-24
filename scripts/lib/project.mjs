// Lectura de ficheros de proyecto. Sin dependencias.
import { existsSync, readFileSync } from 'node:fs';
import { join } from 'node:path';

export const readPackage = (dir) => {
  const f = join(dir, 'package.json');
  return existsSync(f) ? JSON.parse(readFileSync(f, 'utf8')) : null;
};

export const allDeps = (pkg) => ({ ...pkg?.dependencies, ...pkg?.devDependencies });
