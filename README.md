# burguera-ci

Fuente única de verdad de la CI de Burguera Studio. Cada repo llama a estos workflows en lugar de copiar los suyos: una mejora aquí la heredan todos.

**Este repo es público a propósito**, para que cualquier repo del estudio, público o privado, pueda llamarlo. No contiene secretos, nombres de clientes ni datos privados, y no debe contenerlos nunca. Los secretos viven en cada repo llamador.

## Contenido

| Ruta | Qué es |
| --- | --- |
| `.github/workflows/ci-common.yml` | Puertas para cualquier repo: tipos, lint, complejidad, build, seguridad y duplicación |
| `.github/workflows/ci-web.yml` | Puertas para webs: SEO básico, enlaces, Lighthouse y Playwright |
| `.github/workflows/ci-db.yml` | Puertas para apps con base de datos: migraciones destructivas y RLS |
| `.github/workflows/ci-php.yml` | Puertas para PHP en Hostinger: sintaxis y estilo, PHPUnit y Playwright contra staging o producción |
| `.github/workflows/self-test.yml` | Prueba los cuatro anteriores contra `examples/web-minima` y `examples/php-minima` |
| `.github/actions/` | Piezas internas de los workflows |
| `scripts/` | Lógica de las puertas y `check-fleet.mjs` |
| `tools/` | Herramientas de terceros con versión fijada por lockfile |
| `templates/` | Lo que se copia en cada repo |
| `examples/` | Proyectos mínimos que usa el self-test y que sirven de modelo |
| `specs/` | Qué tiene que cumplir cada bloque nuevo |

## Empezar en un repo

1. Copia `templates/caller-web.yml`, `templates/caller-app-db.yml` o `templates/caller-php.yml` como `.github/workflows/ci.yml`.
2. Pega `templates/CLAUDE-anti-slop-block.md` en el `CLAUDE.md` del repo.
3. Instala el hook local.
4. Abre un PR y, cuando los checks hayan salido una vez, exígelos en el ruleset de `main` de ese repo.

Ejemplo mínimo:

```yaml
name: CI
on:
  pull_request:
  push:
    branches: [main]
permissions:
  contents: read
jobs:
  ci:
    uses: Burguerastudio/burguera-ci/.github/workflows/ci-common.yml@main
    with:
      max-complexity: 12
```

## Nombres de los checks

GitHub muestra cada check como `<job llamador> / <job llamado>`. Con los nombres de las plantillas quedan así, y así hay que escribirlos en el ruleset:

| Workflow | Job (nombre exacto) | Job llamador | Check en el ruleset |
| --- | --- | --- | --- |
| `ci-common.yml` | `typecheck-and-lint` | `ci` | `ci / typecheck-and-lint` |
| `ci-common.yml` | `security-iso5055` | `ci` | `ci / security-iso5055` |
| `ci-common.yml` | `duplication-check` | `ci` | `ci / duplication-check` |
| `ci-web.yml` | `web-seo-and-links` | `web` | `web / web-seo-and-links` |
| `ci-web.yml` | `e2e-playwright` | `web` | `web / e2e-playwright` |
| `ci-db.yml` | `db-migrations-and-rls` | `db` | `db / db-migrations-and-rls` |
| `ci-php.yml` | `php-lint` | `php` | `php / php-lint` |
| `ci-php.yml` | `php-tests` | `php` | `php / php-tests` |
| `ci-php.yml` | `e2e-playwright` | `php` | `php / e2e-playwright` |

Estos nombres son un contrato. Si cambia uno aquí, o el id del job en el repo llamador, el ruleset se queda esperando un check que no llega.

**Los rulesets se aplican en cada repo llamador**, no aquí: este repo no puede proteger a los demás.

## ci-common.yml

Permisos: `contents: read`. Secreto opcional: `BUILD_ENV`, variables para el build en formato `.env`; se enmascaran en el log.

| Input | Tipo | Por defecto | Para qué |
| --- | --- | --- | --- |
| `node-version` | string | `22` | Versión de Node. |
| `package-manager` | string | `auto` | auto (según lockfile), npm, pnpm, yarn o bun. |
| `working-directory` | string | `.` | Carpeta del proyecto. |
| `install-command` | string | vacío | Sustituye a la instalación con lockfile congelado. |
| `typecheck-command` | string | vacío | Sustituye a la comprobación de tipos detectada. |
| `lint-command` | string | vacío | Sustituye al script lint. |
| `build-command` | string | vacío | Sustituye al script build. |
| `run-build` | boolean | `true` | Ejecutar el build. |
| `fail-on-missing-typecheck` | boolean | `false` | Fallar (en vez de avisar) si no hay tsconfig ni script de tipos. |
| `fail-on-missing-lint` | boolean | `false` | Fallar (en vez de avisar) si no hay script lint. |
| `max-complexity` | number | `15` | Complejidad ciclomática máxima por función. |
| `complexity-baseline` | string | vacío | Ruta a un JSON con las funciones heredadas que pasan del máximo, relativa a working-directory. Vacío, sin línea base. |
| `duplication-threshold` | number | `10` | Porcentaje máximo de líneas duplicadas. |
| `duplication-paths` | string | vacío | Carpetas a medir. Vacío, las habituales que existan (src, app, lib...) o toda la carpeta. |
| `duplication-ignore` | string | vacío | Patrones glob extra a ignorar, separados por comas. |
| `semgrep-configs` | string | `p/owasp-top-ten p/cwe-top-25 p/typescript p/javascript p/secrets` | Packs o archivos de reglas de Semgrep separados por espacios. |
| `semgrep-exclude-rules` | string | `yaml.github-actions.security.github-actions-mutable-action-tag.github-actions-mutable-action-tag` | Reglas de Semgrep que no se aplican. Por defecto, la que exige fijar las actions por SHA (aquí se fijan por versión mayor). |
| `audit-level` | string | `high` | Gravedad mínima que bloquea en dependencias (low, moderate, high, critical). |
| `audit-omit-dev` | boolean | `false` | Auditar solo dependencias de producción. |

Cómo se comporta:

- **Instalación:** según el lockfile (pnpm, yarn, npm o bun), siempre con el lockfile congelado. En un monorepo lo busca hacia la raíz. Si hay dependencias y no hay lockfile, falla.
- **Tipos:** usa el script `typecheck` si existe. Si solo hay `tsconfig.json`, ejecuta `tsc --noEmit --strict`, o `astro check` si está instalado. Con `references` usa `tsc -b`, que no admite `--strict`: ahí avisa si falta. **Si no hay ni tsconfig ni script, avisa y no falla**, salvo con `fail-on-missing-typecheck: true`.
- **Lint:** script `lint`, o ESLint o Biome si hay configuración. **Si no hay nada, avisa y no falla**, salvo con `fail-on-missing-lint: true`.
- **Complejidad:** se mide en todos los repos, tengan ESLint o no, con la regla `complexity` de un ESLint propio (`tools/calidad`). No añade dependencias al repo ni depende de su configuración. Una excepción se escribe en el código: `// eslint-disable-next-line complexity -- motivo`; con línea base no vale (ver debajo). Mide archivos JavaScript y TypeScript; no entra en el código de dentro de `.astro`, `.vue` o `.svelte`.
- **Semgrep:** cualquier hallazgo bloquea. Por defecto se excluye la regla que exige fijar las actions por SHA, porque aquí se fijan por versión mayor. Para activarla, pasa `semgrep-exclude-rules: " "`.
- **Secretos:** gitleaks revisa los archivos actuales y los commits del cambio, no todo el historial antiguo. Se usa el binario oficial con SHA-256 comprobado. Cada hallazgo sale con archivo, línea y commit, y con el secreto oculto.
- **Duplicación:** falla si el porcentaje de líneas duplicadas supera el umbral.

### Línea base de complejidad

Para repos con funciones heredadas por encima del máximo. Es un JSON versionado con esas funciones y su valor: el máximo sigue igual para todo lo demás y la lista solo puede bajar. Reglas completas en `specs/complexity-baseline.md`.

```json
{
  "max": 15,
  "funciones": {
    "src/lib/pedidos.ts": {
      "Arrow function": [38, 27],
      "Async function 'guardar'": [116]
    }
  }
}
```

**Generarla**, una sola vez, desde una copia local de burguera-ci y con los archivos del repo ya en git:

```bash
npm ci --prefix ../burguera-ci/tools/calidad
MAX_COMPLEXITY=15 ESCRIBIR_LINEA_BASE=complexity-baseline.json node ../burguera-ci/scripts/check-complexity.mjs .
```

Súbela y actívala en el workflow, en el mismo PR:

```yaml
    with:
      complexity-baseline: complexity-baseline.json
```

La ruta y las claves son relativas a la carpeta medida (`working-directory`).

- **Falla** si una función por encima del máximo no está en la lista (también si se ha renombrado o movido de archivo), si una de la lista sube, o si el PR añade funciones a la lista o le sube valores.
- **Avisa** si una función de la lista baja o deja de pasar del máximo.
- **Los `eslint-disable` de `complexity` no cuentan:** esas funciones entran en la lista al generarla y, después, uno nuevo no salva a nadie.

**Recortarla:** cuando salga el aviso, vuelve a ejecutar el comando de generar y sube el resultado. Si alguna función ha subido o hay una nueva, el comando también la apunta, pero la CI no lo acepta.

## ci-web.yml

Permisos: `contents: read` y `deployments: read`. **El workflow llamador tiene que conceder los dos** o GitHub no arranca la ejecución.

Secretos opcionales: `VERCEL_AUTOMATION_BYPASS_SECRET` y `BUILD_ENV`.

| Input | Tipo | Por defecto | Para qué |
| --- | --- | --- | --- |
| `node-version` | string | `22` | Versión de Node (Lighthouse CI pide 22.19 o superior). |
| `package-manager` | string | `auto` | auto (según lockfile), npm, pnpm, yarn o bun. |
| `working-directory` | string | `.` | Carpeta del proyecto. |
| `install-command` | string | vacío | Sustituye a la instalación con lockfile congelado. |
| `preview_url` | string | vacío | URL ya desplegada que se prueba. Tiene prioridad sobre todo lo demás. |
| `wait-for-vercel` | boolean | `true` | Esperar al deployment de Vercel del commit. Si es false, se prueba el build local. |
| `wait-timeout-minutes` | number | `15` | Espera máxima al deployment de Vercel. |
| `vercel-project` | string | vacío | Nombre del proyecto de Vercel, solo si el repo tiene varios. |
| `build-command` | string | vacío | Build local. Vacío, el script build. |
| `start-command` | string | vacío | Comando que sirve el build local (recibe PORT). Vacío, se detecta. |
| `output-dir` | string | vacío | Carpeta de un build estático. Vacío, detecta dist, out o build. |
| `port` | number | `4173` | Puerto del servidor local. |
| `run-seo` | boolean | `true` | Revisar robots.txt, sitemap y canonical. |
| `seo-paths` | string | `/` | Páginas en las que se exige canonical, separadas por espacios o comas. |
| `allow-robots-block` | boolean | `false` | Permitir que robots.txt bloquee toda la web. |
| `require-sitemap` | boolean | `true` | Exigir que haya sitemap. |
| `link-check` | boolean | `true` | Buscar enlaces rotos. |
| `link-exclude` | string | vacío | Expresiones regulares de URL que no se revisan, separadas por espacios. |
| `link-max-pages` | number | `30` | Máximo de páginas del sitemap en las que se revisan enlaces. |
| `run-lighthouse` | boolean | `true` | Ejecutar Lighthouse CI. |
| `lighthouse-urls` | string | `/` | Rutas que mide Lighthouse, separadas por espacios o comas. |
| `lighthouse-config` | string | vacío | Configuración propia de Lighthouse CI. Sustituye a todos los umbrales. |
| `lighthouse-runs` | number | `3` | Pasadas por URL; se compara la mediana. |
| `min-performance` | number | `80` | Nota mínima de rendimiento (0 a 100). |
| `min-accessibility` | number | `90` | Nota mínima de accesibilidad. |
| `min-best-practices` | number | `90` | Nota mínima de buenas prácticas. |
| `min-seo` | number | `90` | Nota mínima de SEO. |
| `max-lcp-ms` | number | `2500` | LCP máximo en milisegundos. |
| `max-cls` | number | `0.1` | CLS máximo. |
| `max-tbt-ms` | number | `300` | TBT máximo en milisegundos (equivalente de laboratorio de INP). |
| `run-e2e` | boolean | `true` | Ejecutar los tests de Playwright. |
| `playwright-args` | string | vacío | Argumentos extra para playwright test. |
| `playwright-browsers` | string | `chromium` | Navegadores que instalar (chromium, firefox, webkit), separados por espacios o comas. |
| `allow-missing-playwright` | boolean | `false` | Avisar, en vez de fallar, si no hay configuración de Playwright. |

Qué URL se prueba, por este orden:

1. `preview_url`, si se indica.
2. El deployment de Vercel de ese commit, si `wait-for-vercel` es `true`. Si falla, si no aparece ninguno en 5 minutos o si no termina a tiempo, el check falla: no cambia al build local por su cuenta.
3. El build local, con `wait-for-vercel: false`. Es lo que toca en los repos sin Vercel conectado a GitHub.

Detalles que conviene saber:

- **robots.txt** que bloquea toda la web es un error en producción y en local, y un aviso en una preview.
- **Lighthouse** compara la mediana de varias pasadas. En las previews omite `is-crawlable`, porque Vercel las marca como noindex. INP solo se mide con usuarios reales, así que en CI se usa TBT. Los informes se guardan como artefacto y no se publican.
- **Sin configuración de Playwright, el check falla.** Mientras se escriben los tests, `allow-missing-playwright: true` lo deja en aviso.
- **Navegadores:** solo Chromium por defecto. Si la configuración de Playwright usa Firefox o WebKit, añádelos en `playwright-browsers`; tardará más, porque necesitan paquetes del sistema.
- **`run-e2e: false`** omite el job, y GitHub da por bueno un check omitido.

La configuración de Playwright debe leer la URL del entorno:

```ts
use: {
  baseURL: process.env.PLAYWRIGHT_BASE_URL ?? 'http://localhost:3000',
  storageState: process.env.PLAYWRIGHT_STORAGE_STATE || undefined,
},
```

### Previews de Vercel protegidas

Crea el secreto en Vercel (Deployment Protection, Protection Bypass for Automation) y guárdalo en el repo llamador como `VERCEL_AUTOMATION_BYPASS_SECRET`. El workflow lo cambia por la cookie de acceso de Vercel y se la pasa a Lighthouse y a Playwright. El secreto solo viaja al host de la preview, nunca a las webs enlazadas ni a terceros, y no se imprime. Las trazas de Playwright sí pueden contener la cookie, que solo abre esa preview: tenlo en cuenta si el repo es público.

## ci-db.yml

Permisos: `contents: read`.

| Input | Tipo | Por defecto | Para qué |
| --- | --- | --- | --- |
| `working-directory` | string | `.` | Carpeta del proyecto. |
| `migrations-paths` | string | vacío | Carpetas separadas por espacios o comas. Vacío, detecta prisma/migrations, supabase/migrations, drizzle y migrations. |
| `base-ref` | string | vacío | Rama o commit con el que comparar. Vacío, la base del PR o el commit anterior al push. |
| `allow-destructive-marker` | string | `burguera:destructive-approved` | Marcador que, en un comentario SQL del archivo, aprueba sus operaciones destructivas. |
| `require-rls` | string | `auto` | auto (si se detecta Supabase, tablas del esquema public), true (toda tabla nueva) o false. |
| `rls-schemas` | string | `public` | Esquemas expuestos en los que se exige RLS. |

Revisa solo las migraciones `.sql` nuevas o modificadas respecto a la base del PR o al commit anterior del push. Los `down.sql` no cuentan.

- **Operaciones destructivas:** `DROP TABLE`, `DROP COLUMN`, `DROP SCHEMA`, `DROP DATABASE`, `TRUNCATE` y `DELETE FROM` sin `WHERE`. Fallan salvo que el archivo lleve el marcador en un comentario, siempre con el visto bueno de Mati:

  ```sql
  -- burguera:destructive-approved: tabla sin uso, copia hecha el 3 de marzo
  drop table antigua;
  ```

- **RLS:** cada tabla nueva de un esquema expuesto necesita `ENABLE ROW LEVEL SECURITY` y al menos una `CREATE POLICY`. En `auto` se aplica si hay Supabase o si se conceden permisos a `anon` o `authenticated`. Para una tabla que solo usa el servidor, deja escrita la intención: `create policy "solo servidor" on tabla using (false);`.

Es análisis del texto SQL: no se conecta a la base de datos y no ve las tablas creadas con SQL generado al vuelo.

## ci-php.yml

Para webs y apps en PHP publicadas en Hostinger, sin preview de Vercel. Permisos: `contents: read`.

Son tres jobs independientes: `php-lint`, `php-tests` y `e2e-playwright`. Herramientas fijadas: PHP_CodeSniffer 4.0.4 y Composer 2.11.4, las dos con SHA-256 comprobado. PHPUnit y Playwright salen de los lockfiles del repo.

| Input | Tipo | Por defecto | Para qué |
| --- | --- | --- | --- |
| `php-version` | string | `8.4` | Versión de PHP. La misma que en el hosting. |
| `php-extensions` | string | `mbstring, intl, gd, pdo_mysql` | Extensiones de PHP separadas por comas. |
| `working-directory` | string | `.` | Carpeta de composer.json y phpunit.xml. |
| `run-lint` | boolean | `true` | Revisar sintaxis y estilo. |
| `lint-directory` | string | `.` | Carpeta en la que se revisan sintaxis y estilo. |
| `run-phpcs` | boolean | `true` | Revisar el estilo. Si es false, solo se revisa la sintaxis. |
| `phpcs-standard` | string | `PSR12` | Estándar de PHP_CodeSniffer si el repo no tiene su propia configuración. |
| `phpcs-exclude` | string | vacío | Patrones de PHP_CodeSniffer que no se revisan, separados por comas (por ejemplo `*/heredado/*`). |
| `phpcs-fail-on-warnings` | boolean | `false` | Fallar también con los avisos de estilo. |
| `phpcs-command` | string | vacío | Sustituye a PHP_CodeSniffer. Se ejecuta en working-directory, después de composer install. |
| `run-tests` | boolean | `true` | Ejecutar los tests de PHP. |
| `tests-command` | string | vacío | Sustituye a vendor/bin/phpunit. |
| `tests-args` | string | vacío | Argumentos extra para el comando de tests. |
| `allow-missing-tests` | boolean | `false` | Avisar, en vez de fallar, si no hay tests de PHP. |
| `database` | boolean | `false` | Levantar una base de datos vacía para los tests de integración. |
| `database-image` | string | `mariadb:11.4` | Imagen de MariaDB o MySQL. |
| `database-name` | string | `pruebas` | Base que se crea vacía. |
| `database-user` | string | `pruebas` | Usuario de pruebas. Puede crear y borrar bases. |
| `database-password` | string | `pruebas` | Clave de pruebas de la base del job. Nunca una clave real. |
| `database-host-var` | string | `DB_HOST` | Variable de entorno en la que los tests leen el host. |
| `database-port-var` | string | `DB_PORT` | Variable de entorno en la que los tests leen el puerto. |
| `database-user-var` | string | `DB_USER` | Variable de entorno en la que los tests leen el usuario. |
| `database-password-var` | string | `DB_PASSWORD` | Variable de entorno en la que los tests leen la clave. |
| `database-name-var` | string | `DB_NAME` | Variable de entorno en la que los tests leen el nombre de la base. |
| `run-e2e` | boolean | `true` | Ejecutar los tests de Playwright. |
| `base-url` | string | vacío | URL de staging o de producción que se prueba. Tiene prioridad sobre el secreto E2E_BASE_URL. |
| `allow-missing-url` | boolean | `false` | Avisar, en vez de fallar, si no hay URL. |
| `start-command` | string | vacío | Comando que sirve el proyecto dentro del propio job (recibe PORT). Sustituye a la URL remota. |
| `port` | number | `4173` | Puerto del servidor que arranca start-command. |
| `node-version` | string | `22` | Versión de Node. |
| `package-manager` | string | `auto` | auto (según lockfile), npm, pnpm, yarn o bun. |
| `install-command` | string | vacío | Sustituye a la instalación de Node con lockfile congelado. |
| `playwright-config` | string | vacío | Archivo de configuración de Playwright, o su carpeta, desde la raíz del repo. Vacío, working-directory. |
| `playwright-args` | string | vacío | Argumentos extra para playwright test. |
| `playwright-browsers` | string | `chromium` | Navegadores que instalar (chromium, firefox, webkit), separados por espacios o comas. |
| `allow-missing-playwright` | boolean | `false` | Avisar, en vez de fallar, si no hay configuración de Playwright. |
| `upload-report` | string | `auto` | Guardar el informe de Playwright. auto (solo si no hay secretos de E2E), always o never. |

Todos los secretos son opcionales, siempre que la URL llegue por un sitio u otro:

| Secreto | Para qué |
| --- | --- |
| `E2E_BASE_URL` | URL de staging o de producción, si no puede verse en el log. Alternativa a `base-url`. |
| `E2E_HTTP_USER` y `E2E_HTTP_PASSWORD` | Autenticación básica del staging. |
| `E2E_LOGIN_USER` y `E2E_LOGIN_PASSWORD` | Usuario de prueba con el que los tests inician sesión. |

Cómo se comporta:

- **Sintaxis:** `php -l` en todos los `.php` versionados de `lint-directory`, menos `vendor` y `node_modules`. No tiene exclusiones.
- **Estilo:** manda la configuración del repo (`.phpcs.xml`, `phpcs.xml` o sus versiones `.dist`), en `lint-directory` o más arriba. Si no hay, se usa `phpcs-standard`. Los avisos se ven y no bloquean, salvo con `phpcs-fail-on-warnings: true`. Si las reglas vienen de un paquete de Composer, usa `phpcs-command: vendor/bin/phpcs`.
- **Composer:** `composer install` con el lockfile. Si hay paquetes y falta `composer.lock`, falla.
- **Tests:** `vendor/bin/phpunit` si hay `phpunit.xml`, `phpunit.xml.dist` o `phpunit.dist.xml`, o lo que diga `tests-command`. Pide PHPUnit 9.6 o superior; con uno más antiguo, usa `tests-command`. **Sin tests, falla**, salvo con `allow-missing-tests: true`.
- **Base de datos:** con `database: true` hay un MariaDB vacío en `127.0.0.1:3306` que desaparece al acabar. El usuario puede crear y borrar bases. Los tests reciben los datos en las variables que digan los inputs `database-*-var`; vacío, esa no se publica. Pide PHP 8.1 o superior. Las claves son de usar y tirar: nunca pongas una real.
- **URL de los E2E:** `base-url` y, si está vacío, el secreto `E2E_BASE_URL`. **Sin ninguno de los dos, falla**, salvo con `allow-missing-url: true`. Antes de abrir el navegador se comprueba que responde: un 401, un error 5xx o un fallo de red paran el job con el motivo.
- **Playwright:** los tests reciben `PLAYWRIGHT_BASE_URL`, `BASE_URL` y los cuatro secretos de acceso con su mismo nombre. **Sin configuración, falla**, salvo con `allow-missing-playwright: true`.
- **`run-lint`, `run-tests` y `run-e2e` en `false`** omiten el job, y GitHub da por bueno un check omitido.

### Usarlo en un repo PHP

1. Copia `templates/caller-php.yml` como `.github/workflows/ci.yml`.
2. Ajusta `php-version` a la de Hostinger y `working-directory` a la carpeta donde están `composer.json` y `phpunit.xml`. Si Playwright vive en otra, indícala en `playwright-config`.
3. En el repo, en Settings, Secrets and variables, Actions, crea lo que haga falta:

   | Nombre | Dónde | Cuándo |
   | --- | --- | --- |
   | `E2E_BASE_URL` | Variables | La URL puede verse en el log |
   | `E2E_BASE_URL` | Secrets | La URL no puede verse. Crea una u otra, no las dos |
   | `E2E_HTTP_USER` y `E2E_HTTP_PASSWORD` | Secrets | El staging pide usuario y clave al entrar |
   | `E2E_LOGIN_USER` y `E2E_LOGIN_PASSWORD` | Secrets | Hay tests que inician sesión, con un usuario solo de pruebas |

4. Adapta la configuración de Playwright, como se explica debajo.
5. Abre un PR y, cuando los checks hayan salido una vez, exígelos en el ruleset: `php / php-lint`, `php / php-tests` y `php / e2e-playwright`, además de los de `ci`.

Ejemplo con todo el proyecto PHP dentro de un módulo y sus propias variables para la base de datos:

```yaml
  php:
    uses: Burguerastudio/burguera-ci/.github/workflows/ci-php.yml@main
    with:
      working-directory: modulos/mi-modulo # Composer, PHPUnit y Playwright; el lint revisa todo el repo
      database: true
      database-user: rp
      database-password: rp
      database-host-var: RP_DB_HOST
      database-user-var: RP_DB_USUARIO
      database-password-var: RP_DB_CLAVE
      base-url: ${{ vars.E2E_BASE_URL }}
      playwright-args: --project=chromium
```

**Si el repo ya tiene mucho código**, PSR-12 puede dar cientos de errores el primer día. Empieza con `run-phpcs: false`, que deja solo la sintaxis, o con un `phpcs.xml.dist` que pida pocas reglas, y ve subiendo. `phpcbf` corrige solo buena parte.

### Playwright contra una URL remota

La configuración tiene que leer `PLAYWRIGHT_BASE_URL` y, cuando exista, no arrancar servidores locales. Si cada proyecto fija su propia `baseURL`, esa gana a la general: hay que cambiarla en cada proyecto.

```js
const remota = process.env.PLAYWRIGHT_BASE_URL;
const MOTORES = [['chromium', 8799], ['webkit', 8798]];

export default defineConfig({
  use: {
    // "origin" evita que la clave del staging viaje a otros dominios.
    httpCredentials: remota && process.env.E2E_HTTP_USER
      ? { username: process.env.E2E_HTTP_USER, password: process.env.E2E_HTTP_PASSWORD, origin: new URL(remota).origin }
      : undefined,
  },
  projects: MOTORES.map(([motor, puerto]) => ({
    name: motor,
    use: { browserName: motor, baseURL: remota || `http://localhost:${puerto}` },
  })),
  webServer: remota ? undefined : MOTORES.map(([motor, puerto]) => ({
    command: `${process.env.RP_PHP || 'php'} pruebas/arrancar.php ${puerto}`,
    url: `http://localhost:${puerto}/`,
  })),
});
```

Otra opción, si la configuración local es complicada: un archivo aparte, como `playwright.remoto.config.js`, y `playwright-config` apuntando a él.

Lo que hay que tener en cuenta:

- **Se prueba lo que está desplegado en esa URL, no el código del PR.** El check dice si el staging o la web están sanos; para que valide un cambio, ese cambio tiene que estar subido antes.
- **Los tests escriben de verdad.** Contra producción, un formulario enviado es un mensaje o una reserva real. Marca los que solo leen (por ejemplo con `@remoto` en el título) y limita la ejecución con `playwright-args: --grep @remoto`.
- **Los datos sembrados en local no existen en remoto.** Los tests que dependen de ellos no sirven sin adaptarlos.
- **Navegadores:** si la configuración tiene un proyecto de WebKit, añade `playwright-browsers: "chromium webkit"` o limita con `playwright-args: --project=chromium`.
- **Staging en una subcarpeta:** termina la URL en `/` y usa rutas relativas en los tests, `goto('./contacto')` y no `goto('/contacto')`.
- **PR desde forks y de Dependabot:** GitHub no les pasa los secretos, así que los E2E fallan si dependen de ellos.
- **403:** el workflow solo avisa. Suele ser el hosting, que bloquea las direcciones de GitHub.

### Credenciales e informe

Las credenciales solo entran por secretos y se enmascaran en el log, también en base64 y codificadas para URL. El informe de Playwright es otra cosa: las trazas guardan cabeceras y campos rellenados, y **GitHub no enmascara los artefactos**. Por eso `upload-report: auto` no lo guarda si el job ha recibido algún secreto de E2E. Con `always` se guarda siempre: no lo uses en un repo público.

`start-command` sirve el proyecto dentro del propio job, con PHP instalado, y prueba esa copia en vez de la URL remota. No instala Composer ni levanta la base de datos; si hace falta, el propio comando puede empezar por `composer install`. Se escribe en el log: no pongas claves dentro.

## Herramientas en todos los jobs

La acción `.github/actions/herramientas`, que usan los workflows para preparar cada job, deja en el PATH [ripgrep](https://github.com/BurntSushi/ripgrep) 16.0.0 (`rg`, con PCRE2), porque la imagen del runner no lo trae y hay lints de repos que lo necesitan. Como gitleaks, lychee y PHP_CodeSniffer, se descarga con `scripts/install-tool.sh`, con versión y SHA-256 fijados. Solo hay versión para Linux x86_64: en otra arquitectura el job falla y lo dice.

## De dónde salen los scripts

Los workflows usan `$/.github/actions/...`, la referencia de GitHub al propio repo del workflow en el commit que se está ejecutando. Así workflow y scripts van siempre a la par, y no se copia nada dentro del repo llamador.

## Hook local

```bash
curl -fsSL https://raw.githubusercontent.com/Burguerastudio/burguera-ci/main/templates/pre-push-hook.sh -o .git/hooks/pre-push
chmod +x .git/hooks/pre-push
```

Antes de cada push revisa secretos (gitleaks si está instalado; si no, patrones evidentes), tipos y lint. Vale igual para personas y para Claude Code. Es una ayuda rápida: quien manda es la CI.

## Bloque para CLAUDE.md

Copia `templates/CLAUDE-anti-slop-block.md` entero en el `CLAUDE.md` del repo, con sus dos comentarios `burguera:anti-slop`. Son los que permiten encontrarlo y actualizarlo. Los cambios se hacen aquí y después se copian.

## Auditar la flota

```bash
node scripts/check-fleet.mjs                          # tabla en consola
node scripts/check-fleet.mjs --markdown informe.md    # además, informe en Markdown
node scripts/check-fleet.mjs --json > informe.json    # JSON por la salida estándar
```

Necesita Node 20 o superior y `gh` con la sesión iniciada. Es de solo lectura. Otras opciones: `--owner`, `--max-branches` (5) y `--concurrency` (8).

| Estado | Criterio |
| --- | --- |
| Verde | Llama a burguera-ci, protege la rama principal, lleva el bloque anti-slop, tiene Playwright y Sentry, y no pasa del máximo de ramas |
| Amarillo | Cumple solo una parte |
| Rojo | No llama a burguera-ci y no consta protección en la rama principal |
| Error | No se ha podido auditar; el resto sigue |

Un `?` en protección significa que GitHub no deja consultarla. **El informe lleva nombres de repos privados: no lo subas aquí.** El `.gitignore` ya excluye `informe*.md` e `informe*.json`.

## Cambiar este repo

Un cambio en `main` llega a todos los repos en su siguiente ejecución, así que va por PR y con el `self-test` en verde. En local:

```bash
node --test tests/*.test.mjs
```

`tests/php-real.test.mjs` necesita `php` y `phpcs` en el PATH; donde no estén, se omite. El self-test los exige con `EXIGIR_PHP=true`.
