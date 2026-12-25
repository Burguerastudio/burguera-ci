// El paso "Secretos (gitleaks)" tiene que decir dónde está cada hallazgo sin enseñar el valor.
// Las banderas se leen del propio workflow. El token falso se genera al ejecutar: no hay ninguno en el repo.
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
const alfabeto = 'ABCDEFGHIJKLMNOPQRSTUVWXYZabcdefghijklmnopqrstuvwxyz0123456789';
const token = `ghp_${Array.from({ length: 36 }, () => alfabeto[randomInt(alfabeto.length)]).join('')}`;
let gitleaks;

// Sin la configuración de git de la máquina: ni firma de commits ni hooks.
const git = (...args) => execFileSync('git', ['-c', 'user.name=Test', '-c', 'user.email=test@example.invalid', ...args], {
  cwd: repo,
  env: { ...process.env, GIT_CONFIG_GLOBAL: '/dev/null', GIT_CONFIG_NOSYSTEM: '1' },
});

before(() => {
  if (process.env.GITLEAKS_BIN) {
    gitleaks = resolve(process.env.GITLEAKS_BIN);
  } else {
    execFileSync('bash', [join(raiz, 'scripts/install-tool.sh'), 'gitleaks', join(temporal, 'bin')], { stdio: 'inherit' });
    gitleaks = join(temporal, 'bin', 'gitleaks');
  }
  execFileSync('git', ['init', '--quiet', repo]);
  writeFileSync(join(repo, 'config.js'), `// Token falso de prueba\nconst token = "${token}";\n`);
  git('add', 'config.js');
  git('commit', '--quiet', '-m', 'Añade config');
});

after(() => rmSync(temporal, { recursive: true, force: true }));

// Banderas de la llamada `"$gitleaks" <modo> .` del workflow, sin --log-opts (depende del rango de la CI).
function banderas(modo) {
  const llamada = workflow.match(new RegExp(`"\\$gitleaks" ${modo} \\. (.*?) \\|\\|`));
  assert.ok(llamada, `No encuentro la llamada "gitleaks ${modo}" en ci-common.yml`);
  return llamada[1].split(/\s+/).filter((bandera) => !bandera.startsWith('--log-opts'));
}

for (const [modo, campos] of [['git', ['File:', 'Line:', 'Commit:']], ['dir', ['File:', 'Line:']]]) {
  test(`gitleaks ${modo}: archivo y línea de cada hallazgo, con el secreto oculto`, (t) => {
    const resultado = spawnSync(gitleaks, [modo, '.', ...banderas(modo)], { cwd: repo, encoding: 'utf8' });
    assert.ifError(resultado.error);
    const salida = stripVTControlCharacters(resultado.stdout + resultado.stderr);
    // Antes de imprimir nada: la salida no puede llevar el valor, ni entero ni sin el prefijo.
    assert.ok(!salida.includes(token.slice(4)), 'La salida enseña el valor del secreto');
    t.diagnostic(`Salida de gitleaks ${modo}:\n${salida}`);
    assert.equal(resultado.status, 1, 'gitleaks tiene que fallar al encontrar el secreto');
    for (const campo of [...campos, 'REDACTED', 'config.js']) {
      assert.ok(salida.includes(campo), `Falta "${campo}" en la salida de gitleaks ${modo}`);
    }
  });
}
