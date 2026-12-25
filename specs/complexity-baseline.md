# Spec: línea base de complejidad

Estado: implementado, pendiente de la primera pasada en GitHub. Workflow: `.github/workflows/ci-common.yml`, input `complexity-baseline`. Lógica: `scripts/check-complexity.mjs` y `scripts/lib/linea-base.mjs`.

## Problema

Un repo con código heredado puede tener funciones muy por encima del máximo de complejidad. Sin línea base solo quedan dos salidas malas: subir el máximo para todo el repo o llenar el código de `eslint-disable`. En los dos casos, el código nuevo deja de estar vigilado.

## Alcance

Una lista opcional y versionada de las funciones heredadas que pasan del máximo, que funciona como trinquete: solo puede bajar. Queda fuera reducir la complejidad de esas funciones y tener listas parecidas para otras puertas.

## Requisitos

### Compatibilidad

- **CB-01.** Sin `complexity-baseline`, el check hace lo mismo que antes: mismos mensajes, mismas anotaciones, mismo código de salida y mismo checkout de un solo commit.

### Medida y formato

- **CB-02.** Se miden los mismos archivos y con la misma regla que sin línea base. La única diferencia es CB-09.
- **CB-03.** Cada función se identifica por su archivo, relativo a la carpeta medida, y por el nombre que le da ESLint (`Async function 'guardar'`, `Arrow function`). El número de línea no cuenta.
- **CB-04.** Si un archivo tiene varias funciones con el mismo nombre, se guardan sus valores de mayor a menor y se comparan posición a posición.
- **CB-05.** El archivo es un JSON con `max` y `funciones`. Si falta, si no es un JSON válido, si no tiene el formato esperado o si `max` no coincide con `max-complexity`, el check falla y dice por qué.

### Qué falla y qué avisa

- **CB-06.** Falla una función por encima del máximo que no está en la lista: nueva, renombrada, movida de archivo o repetida de más. Sale anotada con archivo y línea.
- **CB-07.** Falla una función de la lista que sube de valor. Sale anotada con archivo y línea.
- **CB-08.** Avisa, sin fallar, si una función de la lista baja (con el valor nuevo) o deja de pasar del máximo o de existir. El aviso pide recortar la lista. Si un archivo no se puede analizar, sus funciones no se dan por desaparecidas.
- **CB-09.** Los comentarios de ESLint dentro del código no cuentan: una función con `eslint-disable`, con `/* eslint complexity: off */` o con un máximo propio se trata como las demás.

### La lista solo baja

- **CB-10.** La línea base se compara con la del commit `COMPARAR_CON`, que en la CI es `HEAD^1`: la punta de la rama base en un PR y el commit anterior en un push. Falla si añade una función, añade una entrada repetida o sube un valor.
- **CB-11.** Si en ese commit no existía el archivo, se acepta como punto de partida y se deja constancia con una nota.
- **CB-12.** Si no hay commit con el que comparar, o su línea base no se puede leer, avisa y sigue con el resto de comprobaciones.
- **CB-13.** El máximo de la línea base tampoco puede subir. Sí puede bajar, y entonces pueden entrar las funciones que asoman, con valores que antes cabían.

### Generarla

- **CB-14.** Con `ESCRIBIR_LINEA_BASE=ruta`, el script escribe las funciones que hoy pasan del máximo, con las claves ordenadas, y termina con 0 sin comprobar nada.

## Criterios de aceptación

| Criterio | Cómo se comprueba |
| --- | --- |
| CB-01 a CB-14 | `tests/check-complexity.test.mjs`, con repos de git temporales |
| Sin el input, nada cambia en un repo real | Misma salida y mismo código que el script anterior, comprobado a mano antes de fusionar |
| Lo que ya había sigue en verde | Jobs `scripts` y `ci` del self-test |

## Decisiones

- **Los comentarios de ESLint se desactivan con `noInlineConfig`**, en vez de leer `suppressedMessages`. ESLint 10 guarda ahí las funciones con `eslint-disable`, con el mismo mensaje, pero un `/* eslint complexity: off */` no deja rastro en ningún sitio.
- **El valor se saca del texto del mensaje**, porque ESLint no lo da aparte. Si una versión nueva cambia el texto, el script se para con un error en vez de dar por buena la función.
- **Renombrar o mover una función heredada falla a propósito.** La lista no puede crecer, así que tocarla obliga a dejarla por debajo del máximo.
- **`COMPARAR_CON` se pasa siempre** y el script lo ignora sin línea base. El checkout solo trae dos commits cuando hace falta.

## Límites conocidos

- En un push directo de varios commits solo se compara el último con el anterior. En los PR se compara el cambio entero.
- Cambiar la ruta en `complexity-baseline` cuenta como crear la lista (CB-11). La nota del check lo deja a la vista: hay que mirarla al revisar el PR.
