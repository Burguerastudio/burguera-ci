// ripgrep fijado: install-tool.sh y la acción herramientas, sin descargar nada.
// curl, sha256sum y uname se sustituyen por dobles puestos delante en el PATH.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { chmodSync, existsSync, mkdirSync, mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { delimiter, join } from 'node:path';
import { test } from 'node:test';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const instalador = join(raiz, 'scripts/install-tool.sh');
const URL_RG = 'https://github.com/BurntSushi/ripgrep/releases/download/16.0.0/ripgrep-16.0.0-x86_64-unknown-linux-gnu.tar.gz';
const SUMA_RG = '165451eaf35f977c0bd6cff1fb93e4fcce0ebd87e90a4b5e976507baf50f4a03';

function ejecutable(ruta, cuerpo) {
  writeFileSync(ruta, `#!/usr/bin/env bash\n${cuerpo}\n`);
  chmodSync(ruta, 0o755);
}

// Carpeta temporal con un "paquete" como el oficial (rg dentro de una subcarpeta) y los dobles.
function preparar(t, { arquitectura = 'x86_64', sumaCorrecta = true } = {}) {
  const base = mkdtempSync(join(tmpdir(), 'ripgrep-'));
  t.after(() => rmSync(base, { recursive: true, force: true }));
  const dobles = join(base, 'dobles');
  const contenido = join(base, 'contenido', 'ripgrep-falso');
  mkdirSync(dobles);
  mkdirSync(contenido, { recursive: true });
  ejecutable(join(contenido, 'rg'), 'echo "ripgrep 16.0.0"');
  execFileSync('tar', ['-czf', join(base, 'paquete.tar.gz'), '-C', join(base, 'contenido'), '.']);
  ejecutable(join(dobles, 'uname'), `case "$1" in -m) echo ${arquitectura} ;; *) echo Linux ;; esac`);
  ejecutable(join(dobles, 'curl'), `echo "\${@: -1}" >> "${base}/urls"\nwhile [ "$1" != "-o" ]; do shift; done\ncp "${base}/paquete.tar.gz" "$2"`);
  ejecutable(join(dobles, 'sha256sum'), `cat >> "${base}/sumas"\nexit ${sumaCorrecta ? 0 : 1}`);
  const env = { ...process.env, PATH: `${dobles}${delimiter}${process.env.PATH}` };
  const leer = (nombre) => (existsSync(join(base, nombre)) ? readFileSync(join(base, nombre), 'utf8') : '');
  return { base, env, leer };
}

const instalar = (nombre, destino, env) => spawnSync('bash', [instalador, nombre, destino], { env, encoding: 'utf8' });

test('ripgrep: URL y suma fijadas, e instala el binario rg', (t) => {
  const { base, env, leer } = preparar(t);
  const resultado = instalar('ripgrep', join(base, 'bin'), env);
  assert.equal(resultado.status, 0, resultado.stderr);
  assert.equal(leer('urls').trim(), URL_RG);
  assert.ok(leer('sumas').startsWith(`${SUMA_RG}  `), leer('sumas'));
  assert.ok(existsSync(join(base, 'bin', 'rg')));
});

test('ripgrep: si la suma no coincide, no instala nada', (t) => {
  const { base, env } = preparar(t, { sumaCorrecta: false });
  assert.notEqual(instalar('ripgrep', join(base, 'bin'), env).status, 0);
  assert.ok(!existsSync(join(base, 'bin', 'rg')));
});

test('ripgrep: fuera de x86_64 falla con un mensaje claro y sin descargar', (t) => {
  const { base, env, leer } = preparar(t, { arquitectura: 'aarch64' });
  const resultado = instalar('ripgrep', join(base, 'bin'), env);
  assert.equal(resultado.status, 2);
  assert.match(resultado.stderr, /solo .*Linux x86_64.*aarch64/);
  assert.equal(leer('urls'), '');
});

test('una herramienta desconocida sigue fallando', (t) => {
  const { base, env, leer } = preparar(t);
  const resultado = instalar('no-existe', join(base, 'bin'), env);
  assert.equal(resultado.status, 2);
  assert.match(resultado.stderr, /Herramienta desconocida/);
  assert.equal(leer('urls'), '');
});

test('herramientas: deja rg en el PATH y la segunda vez no vuelve a descargar', (t) => {
  const { base, env, leer } = preparar(t);
  const accion = readFileSync(join(raiz, '.github/actions/herramientas/action.yml'), 'utf8');
  const bloque = accion.split(/^ {6}run: \|\n/m)[1];
  assert.ok(bloque, 'No encuentro el bloque run de la acción herramientas');
  const entorno = {
    ...env,
    RUTA: join(raiz, '.github/actions/herramientas'),
    PAQUETE: '',
    RUNNER_TEMP: join(base, 'runner'),
    GITHUB_ENV: join(base, 'github-env'),
    GITHUB_PATH: join(base, 'github-path'),
  };
  for (let vez = 0; vez < 2; vez += 1) {
    const resultado = spawnSync('bash', ['-eo', 'pipefail', '-c', bloque], { env: entorno, encoding: 'utf8' });
    assert.equal(resultado.status, 0, resultado.stderr);
  }
  const carpetas = leer('github-path').trim().split('\n');
  assert.ok(existsSync(join(carpetas[0], 'rg')), 'rg no está en la carpeta añadida al PATH');
  assert.equal(new Set(carpetas).size, 1);
  assert.equal(leer('urls').trim().split('\n').length, 1);
});
