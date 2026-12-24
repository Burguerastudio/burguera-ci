# burguera-ci

Fuente única de verdad de la CI de Burguera Studio. Cada repo llama a estos workflows en lugar de copiar los suyos: una mejora aquí la heredan todos.

**Este repo es público a propósito**, para que cualquier repo del estudio, público o privado, pueda llamarlo. No contiene secretos, nombres de clientes ni datos privados, y no debe contenerlos nunca. Los secretos viven en cada repo llamador.

## Contenido

| Ruta | Qué es |
| --- | --- |
| `.github/workflows/ci-common.yml` | Puertas para cualquier repo: tipos, lint, complejidad, build, seguridad y duplicación |
| `.github/workflows/ci-web.yml` | Puertas para webs: SEO básico, enlaces, Lighthouse y Playwright |
| `.github/workflows/ci-db.yml` | Puertas para apps con base de datos: migraciones destructivas y RLS |
| `.github/workflows/self-test.yml` | Prueba los tres anteriores contra `examples/web-minima` |
| `.github/actions/` | Piezas internas de los workflows |
| `scripts/` | Lógica de las puertas y `check-fleet.mjs` |
| `tools/` | Herramientas de terceros con versión fijada por lockfile |
| `templates/` | Lo que se copia en cada repo |

## Empezar en un repo

1. Copia `templates/caller-web.yml` o `templates/caller-app-db.yml` como `.github/workflows/ci.yml`.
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
- **Complejidad:** se mide en todos los repos, tengan ESLint o no, con la regla `complexity` de un ESLint propio (`tools/calidad`). No añade dependencias al repo ni depende de su configuración. Una excepción se escribe en el código: `// eslint-disable-next-line complexity -- motivo`. Mide archivos JavaScript y TypeScript; no entra en el código de dentro de `.astro`, `.vue` o `.svelte`.
- **Semgrep:** cualquier hallazgo bloquea. Por defecto se excluye la regla que exige fijar las actions por SHA, porque aquí se fijan por versión mayor. Para activarla, pasa `semgrep-exclude-rules: " "`.
- **Secretos:** gitleaks revisa los archivos actuales y los commits del cambio, no todo el historial antiguo. Se usa el binario oficial con SHA-256 comprobado.
- **Duplicación:** falla si el porcentaje de líneas duplicadas supera el umbral.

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

### De dónde salen los scripts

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
