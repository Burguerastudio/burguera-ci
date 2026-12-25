// Línea base de complejidad: las funciones heredadas que pasan del máximo. Solo puede bajar.
// Reglas en specs/complexity-baseline.md. Sin dependencias.
import { execFileSync } from 'node:child_process';

// ESLint solo da el nombre y el valor dentro del mensaje.
const MENSAJE = /^(.+) has a complexity of (\d+)\. Maximum allowed is \d+\.$/s;

export function leerMensaje(mensaje) {
  const partes = MENSAJE.exec(mensaje);
  if (!partes) throw new Error(`ESLint ha cambiado el mensaje de complexity y no se puede leer: ${mensaje}`);
  return { nombre: partes[1], valor: Number(partes[2]) };
}

const esObjeto = (v) => typeof v === 'object' && v !== null && !Array.isArray(v);

function validarLista(lista, max, sitio) {
  if (!Array.isArray(lista) || !lista.length || !lista.every(Number.isInteger)) {
    throw new Error(`${sitio} debe ser una lista de números enteros, por ejemplo [20].`);
  }
  if (lista.some((v, i) => i > 0 && v > lista[i - 1])) throw new Error(`${sitio} debe ir de mayor a menor.`);
  if (lista.at(-1) <= max) throw new Error(`${sitio} tiene valores que no pasan de ${max}: sobran en la línea base.`);
}

// Devuelve { max, grupos }, con una entrada en grupos por archivo y nombre de función.
export function interpretar(texto) {
  let datos;
  try {
    datos = JSON.parse(texto);
  } catch (e) {
    throw new Error(`La línea base no es un JSON válido: ${e.message}`);
  }
  if (!esObjeto(datos)) throw new Error('La línea base debe ser un objeto con "max" y "funciones".');
  const { max, funciones } = datos;
  if (!Number.isInteger(max) || max < 1) throw new Error('En la línea base, "max" debe ser un entero positivo.');
  if (!esObjeto(funciones)) throw new Error('En la línea base, "funciones" debe ser un objeto con un archivo por clave.');
  const grupos = new Map();
  for (const [archivo, nombres] of Object.entries(funciones)) {
    if (!esObjeto(nombres)) throw new Error(`En la línea base, ${archivo} debe ser un objeto con una función por clave.`);
    for (const [nombre, valores] of Object.entries(nombres)) {
      validarLista(valores, max, `En la línea base, ${archivo}, ${nombre}`);
      grupos.set(clave(archivo, nombre), { archivo, nombre, valores });
    }
  }
  return { max, grupos };
}

const clave = (archivo, nombre) => JSON.stringify([archivo, nombre]);

// Junta las funciones medidas ({ archivo, nombre, valor, linea }) por archivo y nombre, de mayor a menor.
export function agrupar(medidas) {
  const grupos = new Map();
  for (const { archivo, nombre, valor, linea } of [...medidas].sort((a, b) => b.valor - a.valor || a.linea - b.linea)) {
    const k = clave(archivo, nombre);
    if (!grupos.has(k)) grupos.set(k, { archivo, nombre, valores: [], lineas: [] });
    grupos.get(k).valores.push(valor);
    grupos.get(k).lineas.push(linea);
  }
  return grupos;
}

const ordenar = (a, b) => (a < b ? -1 : Number(a > b));

export function serializar(max, grupos) {
  const funciones = {};
  for (const { archivo, nombre, valores } of [...grupos.values()].sort((a, b) => ordenar(a.archivo, b.archivo) || ordenar(a.nombre, b.nombre))) {
    funciones[archivo] ??= {};
    funciones[archivo][nombre] = valores;
  }
  // Cada lista en una línea. Un salto de línea real nunca está dentro de una cadena de JSON.
  return `${JSON.stringify({ max, funciones }, null, 2).replace(/\[\n[\d,\s]+\]/g, (l) => `[${l.match(/\d+/g).join(', ')}]`)}\n`;
}

// Con varias funciones del mismo nombre, un cambio solo se entiende viendo las dos listas.
const listas = (antes, ahora) => (antes.length > 1 || ahora.length > 1
  ? ` (en la línea base: ${antes.join(', ') || 'ninguna'}; ahora: ${ahora.join(', ') || 'ninguna'})` : '');

// Lo medido contra la línea base, posición a posición. sinAnalizar: archivos de los que no se sabe nada.
export function compararMedida(medido, base, sinAnalizar = new Set()) {
  const fallos = [];
  const avisos = [];
  for (const [k, { archivo, nombre, valores, lineas }] of medido) {
    const antes = base.grupos.get(k)?.valores ?? [];
    const detalle = listas(antes, valores);
    valores.forEach((valor, i) => {
      const sitio = { archivo, linea: lineas[i] };
      if (antes[i] === undefined) {
        fallos.push({ ...sitio, mensaje: `${nombre} tiene complejidad ${valor}, el máximo es ${base.max} y no está en la línea base${detalle}. Divídela: ni añadirla a la lista ni un eslint-disable la dejan pasar.` });
      } else if (valor > antes[i]) {
        fallos.push({ ...sitio, mensaje: `${nombre} sube de ${antes[i]} a ${valor}${detalle}. Una función de la línea base solo puede bajar.` });
      } else if (valor < antes[i]) {
        avisos.push({ ...sitio, mensaje: `${nombre} baja de ${antes[i]} a ${valor}${detalle}. Recorta la línea base.` });
      }
    });
  }
  for (const [k, { archivo, nombre, valores }] of base.grupos) {
    if (sinAnalizar.has(archivo)) continue;
    const ahora = medido.get(k)?.valores ?? [];
    for (const valor of valores.slice(ahora.length)) {
      avisos.push({ mensaje: `${archivo}: ${nombre} (${valor}) ya no pasa de ${base.max} o ya no existe${listas(valores, ahora)}. Recorta la línea base.` });
    }
  }
  return { fallos, avisos };
}

// La línea base del cambio contra la de la rama base: devuelve los motivos por los que ha crecido.
export function compararBases(actual, anterior) {
  const fallos = [];
  if (actual.max > anterior.max) fallos.push(`El máximo de la línea base sube de ${anterior.max} a ${actual.max}: solo puede bajar.`);
  for (const [k, { archivo, nombre, valores }] of actual.grupos) {
    const antes = anterior.grupos.get(k)?.valores ?? [];
    valores.forEach((valor, i) => {
      // Si baja el máximo asoman funciones que antes cabían: esas sí pueden entrar.
      if (valor <= (antes[i] ?? anterior.max)) return;
      const cambio = antes[i] === undefined ? `se añade con ${valor}` : `sube de ${antes[i]} a ${valor}`;
      fallos.push(`${archivo}: ${nombre} ${cambio} en la línea base${listas(antes, valores)}. La lista solo puede bajar.`);
    });
  }
  return fallos;
}

// La línea base tal como está en otro commit: { texto }, { noExistia: true } o { motivo } si no se puede saber.
export function leerDeCommit(carpeta, commit, ruta) {
  if (!commit) return { motivo: 'COMPARAR_CON está vacío' };
  const git = (...args) => execFileSync('git', args, { cwd: carpeta, encoding: 'utf8', stdio: ['ignore', 'pipe', 'pipe'], maxBuffer: 64 * 1024 * 1024 });
  try {
    const sha = git('rev-parse', '--verify', '--quiet', '--end-of-options', `${commit}^{commit}`).trim();
    if (!git('ls-tree', '--name-only', sha, '--', ruta).trim()) return { noExistia: true };
    return { texto: git('show', `${sha}:./${ruta}`) };
  } catch (e) {
    return { motivo: `git no encuentra COMPARAR_CON (${commit}) o no puede leerlo${e.stderr ? `: ${e.stderr.trim()}` : ''}` };
  }
}
