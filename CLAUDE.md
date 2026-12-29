# burguera-ci

Fuente única de verdad de la CI de Burguera Studio. Los demás repos llaman a sus workflows reutilizables (comunes, web, base de datos y PHP) en lugar de copiar los suyos, así que una mejora aquí la heredan todos. Un cambio en `main` llega a todos en su siguiente ejecución: va siempre por PR y con el `self-test` en verde. El detalle de cada workflow está en `README.md`.

## Repo público

Este repo es público a propósito, para que cualquier repo del estudio, público o privado, pueda llamarlo. **Nunca debe contener secretos, nombres de clientes ni datos privados**, tampoco en commits, tests, ejemplos o descripciones de PR. Los secretos viven en cada repo llamador. El informe de `scripts/check-fleet.mjs` lleva nombres de repos privados: no lo subas.

## Validar cambios en local

```bash
npm ci --prefix tools/calidad   # ESLint que usan los tests de complejidad
node --test tests/*.test.mjs
shellcheck scripts/*.sh templates/*.sh
```

`tests/php-real.test.mjs` necesita `php` y `phpcs` en el PATH; donde no estén, se omite.

<!-- burguera:anti-slop -->
## Método anti-slop

Fuente: Burguerastudio/burguera-ci, templates/CLAUDE-anti-slop-block.md. No edites este bloque aquí: se cambia en la fuente y se copia.

### Ciclo de trabajo en 4 pasos

1. **Contexto antes de programar.** Lee la tarea del panel, las decisiones previas, este CLAUDE.md y los PR recientes. Si algo no cuadra, pregunta antes de escribir código.
2. **Entrega siempre en PR.** CI en verde, preview en vivo y resumen de 3 líneas. Si hay interfaz, capturas revisadas en escritorio (1440x900) y móvil (390x844).
3. **Revisión antes de darlo por listo.** Una segunda sesión limpia de Claude Code (revisión D4) comprueba el resultado contra el objetivo original, no contra el código. Si hay cambios visuales, Claude Code compara además las capturas con las propuestas aprobadas guardadas en el repo.
4. **Memoria de errores.** Cada corrección o fallo repetido se convierte en una regla breve en este CLAUDE.md.

### 5 barreras anti-slop

1. **Puertas automáticas que bloquean en CI:** TypeScript estricto, complejidad, Semgrep, auditoría de dependencias, secretos y duplicación. Una puerta en rojo se arregla, no se salta ni se relaja.
2. **Quien programa no se valida solo:** los tests críticos de Playwright los revisa la segunda sesión limpia de Claude Code (revisión D4). Cada bugfix lleva su test de regresión.
3. **Revisión independiente de seguridad y mantenibilidad:** revisión thermo-nuclear, Semgrep y revisión D4.
4. **Sin dependencias nuevas ni duplicación sin justificar en el PR.** Revisión de higiene cada quince días: ramas muertas, dependencias y código sin uso.
5. **Tests E2E e integración reales antes que mocks,** y Sentry en producción.

### Flujo y publicación

- Solo por PR. Nunca push directo a main.
- **Webs:** CI/CD puro. Fusionar el PR a main despliega.
- **Bases y productos propios:** CI/CD más releases versionadas vX.Y.Z, también por PR.

### Calidad de los tests

1. **Mínimo por tipo de proyecto:**
   - Web: navegación, formularios y contacto, SEO básico, 404 y responsive.
   - App con base de datos: autenticación, permisos y RLS, CRUD principal y migraciones.
   - Producto o panel: flujos críticos de negocio.
2. **Programación y revisión separadas en Playwright,** con casos negativos: datos inválidos, sin permisos y errores de red.
3. **Tests reales contra la preview de Vercel,** sin mocks que finjan que algo funciona.
4. **Test de regresión obligatorio** por cada bug que se escape.

### Conectores obligatorios por rol

| Rol | Conectores |
| --- | --- |
| Claude Code (implementación) | Context7, Semgrep, Playwright, Sentry |
| Claude Code (revisión D4) | Playwright, Jam |
| SEO y Analítica | PostHog, GA4, GSC |
| Captación y Ventas, y SEO y Analítica | Apollo, Firecrawl, Apify |
| Apps propias | Resend |

### Bucle de mejora continua

Todo bug, fallo evitable o patrón mejor que aparezca al programar deja dos cosas: el test de regresión en este repo y el cambio en la base común (burguera-ci, este bloque, los repos base y las skills), para que lo hereden todos los repos.
<!-- /burguera:anti-slop -->
