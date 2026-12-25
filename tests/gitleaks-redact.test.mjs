// El paso "Secretos (gitleaks)" tiene que decir dónde está cada hallazgo sin enseñar el valor.
// Las banderas se leen del propio workflow. Los tokens falsos se generan al ejecutar: no hay ninguno en el repo.
import assert from 'node:assert/strict';
import { execFileSync, spawnSync } from 'node:child_process';
import { randomInt } from 'node:crypto';
import { mkdtempSync, readFileSync, rmSync, writeFileSync } from 'node:fs';
import { tmpdir } from 'node:os';
import { join, resolve } from 'node:path';
import { stripVTControlCharacters } from 'node:util';
import { after, before, test } from 'node:test';
import { fileURLToPath } from 'node:url';

const raiz = fileURLToPath(new URL('..', import.meta.url));
const workflow = readFileSync(join(raiz, '.github/workflows/ci-common.yml'), 'utf8');

const temporal = mkdtempSync(join(tmpdir(), 'gitleaks-redact-'));
const repo = join(temporal, 'repo');
const repoDoble = join(temporal, 'repo-doble');
const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const tokenFalso = () => `ghp_${Array.from({ length: 36 }, () => alfabeto[randomInt(alfabeto.length)]).join('')}`;
const token = tokenFalso();
const pareja = [tokenFalso(), tokenFalso()];
let gitleaks;

// Sin la configuración de git de la máquina: ni firma de commits ni hooks.
const git = (cwd, ...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
  cwd,
  env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
});

before(() => {
  if (process.env.GITLEAKS_BIN) {
    gitleaks = resolve(process.env.GITLEAKS_BIN);
  } else {
    execFileSync('bash', [join(raiz, 'scripts/install-tool.sh'), 'gitleaks', join(temporal, 'bin')], { stdio: 'inherit' });
    gitleaks = join(temporal, 'bin', 'gitleaks');
  }
  crearRepo(repo, `const token = "${token}";`);
  crearRepo(repoDoble, `const tokens = ["${pareja[0]}", "${pareja[1]}"];`);
});

function crearRepo(carpeta, linea) {
  execFileSync('git', ['init', '--quiet', carpeta]);
  writeFileSync(join(carpeta, 'config.js'), `// Token falso de prueba\n${linea}\n`);
  git(carpeta, 'add', 'config.js');
  git(carpeta, 'commit', '--quiet', '-m', 'Añade config');
}

after(() => rmSync(temporal, { recursive: true, force: true }));

// Banderas de la llamada `"$gitleaks" <modo> .` del workflow, sin --log-opts (depende del rango de la CI).
function banderas(modo) {
  const llamada = workflow.match(new RegExp(`"\\$gitleaks" ${modo} \\. (.*?) \\|\\|`));
  assert.ok(llamada, `No encuentro la llamada "gitleaks ${modo}" en ci-common.yml`);
  return llamada[1].split(/\s+/).filter((bandera) => !bandera.startsWith('--log-opts'));
}

function ejecutar(modo, carpeta) {
  const resultado = spawnSync(gitleaks, [modo, '.', ...banderas(modo)], { cwd: carpeta, encoding: 'utf8' });
  assert.ifError(resultado.error);
  return { estado: resultado.status, salida: stripVTControlCharacters(resultado.stdout + resultado.stderr) };
}

const trozos = (valor, largo) => Array.from({ length: valor.length - largo + 1 }, (_, i) => valor.slice(i, i + largo));

for (const [modo, campos] of [['git', ['File:', 'Line:', 'Commit:']], ['dir', ['File:', 'Line:']]]) {
  test(`gitleaks ${modo}: archivo y línea de cada hallazgo, con el secreto oculto`, (t) => {
    const { estado, salida } = ejecutar(modo, repo);
    // Antes de imprimir nada: la salida no puede llevar el valor, ni entero ni sin el prefijo.
    assert.ok(!salida.includes(token.slice(4)), 'La salida enseña el valor del secreto');
    t.diagnostic(`Salida de gitleaks ${modo}:\n${salida}`);
    assert.equal(estado, 1, 'gitleaks tiene que fallar al encontrar el secreto');
    for (const campo of [...campos, 'REDACTED', 'config.js']) {
      assert.ok(salida.includes(campo), `Falta "${campo}" en la salida de gitleaks ${modo}`);
    }
  });
}

for (const modo of ['git', 'dir']) {
  test(`gitleaks ${modo}: dos secretos en la misma línea, sin ningún trozo de ninguno`, () => {
    const { estado, salida } = ejecutar(modo, repoDoble);
    // La salida no se imprime ni se pasa a assert: si hay fuga, llevaría trozos de los valores.
    const fugas = pareja.map((valor) => trozos(valor, 6).filter((trozo) => salida.includes(trozo)).length);
    assert.ok(fugas.every((n) => n === 0), `La salida enseña trozos de 6 caracteres: ${fugas[0]} del primero y ${fugas[1]} del segundo`);
    assert.equal(estado, 1, 'gitleaks tiene que fallar al encontrar los secretos');
    assert.equal(salida.match(/^Line:/gm)?.length, 2, 'gitleaks tiene que informar de los dos hallazgos');
  });
}
