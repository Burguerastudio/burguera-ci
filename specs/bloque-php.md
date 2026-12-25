# Spec: bloque PHP en Hostinger

Estado: implementado, pendiente de la primera pasada del self-test en GitHub. Workflow: `.github/workflows/ci-php.yml`. Plantilla: `templates/caller-php.yml`.

## Problema

Los repos PHP que se publican en Hostinger no tienen preview de Vercel ni build de Node. `ci-common` y `ci-web` no miran su sintaxis, su estilo ni sus tests, y no saben probar una web que vive en un staging o en producción.

## Alcance

Un workflow reutilizable con tres jobs independientes: `php-lint`, `php-tests` y `e2e-playwright`. Queda fuera desplegar en Hostinger, preparar datos en el staging y auditar las dependencias de Composer.

## Requisitos

### Lint (`php-lint`)

- **PHP-01.** `php -l` pasa por todos los `.php` versionados de la carpeta, menos los que cuelgan de `vendor` o `node_modules` a cualquier nivel. Un error de sintaxis hace fallar el check y sale anotado con archivo y línea.
- **PHP-02.** El estilo lo revisa PHP_CodeSniffer, con versión y SHA-256 fijados. Si el repo tiene `.phpcs.xml`, `phpcs.xml`, `.phpcs.xml.dist` o `phpcs.xml.dist`, manda esa configuración. Si no, se usa un estándar configurable (PSR-12 por defecto) sobre los archivos versionados.
- **PHP-03.** Hay exclusiones configurables para el estilo. No las hay para la sintaxis.
- **PHP-04.** Los avisos de estilo se enseñan y no bloquean, salvo que se pida.

### Tests (`php-tests`)

- **PHP-05.** Si hay `composer.json`, se instala con el lockfile. Si hay paquetes y falta `composer.lock`, el check falla.
- **PHP-06.** Con `phpunit.xml`, `phpunit.xml.dist` o `phpunit.dist.xml` se ejecuta `vendor/bin/phpunit`. Un comando propio lo sustituye. Una suite vacía cuenta como fallo.
- **PHP-07.** Sin tests, el check falla, salvo con un input explícito que lo deja en aviso.
- **PHP-08.** Se puede pedir una base MariaDB o MySQL efímera. El usuario de pruebas puede crear y borrar bases. El repo elige con qué variables de entorno le llegan el host, el puerto, el usuario, la clave y el nombre.

### E2E (`e2e-playwright`)

- **PHP-09.** La URL llega por el input `base-url` o por el secreto `E2E_BASE_URL`. Si faltan los dos, el check falla y explica qué hay que crear, salvo con un input explícito que lo deja en aviso.
- **PHP-10.** Las credenciales (autenticación básica y login de prueba) solo entran por secretos. Se enmascaran, también en base64 y codificadas para URL, y ningún mensaje propio las escribe. Un usuario sin clave, o al revés, es un error.
- **PHP-11.** Antes de abrir el navegador se comprueba que la URL responde. Un 401, un error de servidor o un fallo de red dan un mensaje claro.
- **PHP-12.** La configuración de Playwright puede estar en cualquier carpeta del repo. Las dependencias se instalan desde el `package.json` más cercano hacia arriba. Sin configuración, el check falla, salvo con un input explícito.
- **PHP-13.** Los tests reciben `PLAYWRIGHT_BASE_URL` y `BASE_URL`. Los navegadores son configurables, con Chromium por defecto.
- **PHP-14.** El informe de Playwright puede llevar credenciales dentro (trazas, cabeceras, campos rellenados) y GitHub no enmascara los artefactos. Por defecto solo se guarda si el job no ha recibido ningún secreto de E2E.
- **PHP-15.** Se puede arrancar un servidor dentro del propio job, para probar sin depender de nada externo.

### Generales

- **PHP-16.** Permiso único: `contents: read`. Sin secretos, URLs reales ni nombres de clientes en este repo.
- **PHP-17.** Plantilla con `ci-common` (job `ci`) y `ci-php` (job `php`), y documentación en el README.

## Criterios de aceptación

| Criterio | Cómo se comprueba |
| --- | --- |
| `examples/php-minima` pasa los tres jobs | Job `php` del self-test |
| Un repo sin tests ni URL avisa y no falla si se permite | Job `php-sin-nada` del self-test |
| Un error de sintaxis y uno de estilo hacen fallar el lint | Job `php-fallos` del self-test, con PHP y PHP_CodeSniffer reales (`tests/php-real.test.mjs`) |
| El usuario de la base crea y borra bases, con nombres de variable propios | Test de integración del ejemplo, con `--fail-on-skipped` |
| La autenticación básica llega a los tests y no sale en el log | Job `php` del self-test, con credenciales de ejemplo, y `tests/php.test.mjs` |
| Sin URL, sin configuración o sin tests, falla con un mensaje claro | `tests/php.test.mjs` |
| Lo que ya había sigue en verde | Jobs `scripts`, `ci`, `web` y `db` del self-test |

## Decisiones

- **Tres jobs y no uno**, para que cada check tenga nombre propio en el ruleset y se vea qué falla.
- **`base-url` gana al secreto** si llegan los dos, como `preview_url` en `ci-web`.
- **La URL conserva su ruta** (`https://ejemplo.test/staging/`): en Hostinger un staging puede vivir en una subcarpeta.
- **Los E2E prueban lo que está desplegado en esa URL**, no el código del PR. Es una limitación del enfoque, documentada en el README.
