// Utilidades comunes para hablar con GitHub Actions. Sin dependencias.
import { appendFileSync } from 'node:fs';

const escapar = (s) => String(s).replace(/%/g, '%25').replace(/\r/g, '%0D').replace(/\n/g, '%0A');
const escaparProp = (s) => escapar(s).replace(/:/g, '%3A').replace(/,/g, '%2C');

function anotar(tipo, mensaje, { file, line } = {}) {
  if (process.env.GITHUB_ACTIONS !== 'true') {
    const sitio = file ? `${file}${line ? `:${line}` : ''} ` : '';
    console.log(`[${tipo}] ${sitio}${mensaje}`);
    return;
  }
  const props = [file && `file=${escaparProp(file)}`, line && `line=${line}`].filter(Boolean).join(',');
  console.log(`::${tipo}${props ? ` ${props}` : ''}::${escapar(mensaje)}`);
}

export const error = (m, p) => anotar('error', m, p);
export const warning = (m, p) => anotar('warning', m, p);
export const notice = (m, p) => anotar('notice', m, p);

// Tapa un valor en todo lo que el job escriba después. Fuera de GitHub no hace nada: escribirlo sería enseñarlo.
export const mascara = (v) => { if (process.env.GITHUB_ACTIONS === 'true') console.log(`::add-mask::${escapar(v)}`); };

// Escribe salidas del paso. Un salto de línea en un valor podría colar otra salida, así que se rechaza.
export function setOutputs(valores) {
  for (const [k, v] of Object.entries(valores)) {
    if (/[\r\n]/.test(String(v))) throw new Error(`La salida ${k} contiene un salto de línea.`);
    if (process.env.GITHUB_OUTPUT) appendFileSync(process.env.GITHUB_OUTPUT, `${k}=${v}\n`);
    console.log(`${k}=${v}`);
  }
}

export const resumen = (md) => { if (process.env.GITHUB_STEP_SUMMARY) appendFileSync(process.env.GITHUB_STEP_SUMMARY, `${md}\n`); };

export const lista = (s) => String(s ?? '').split(/[\s,]+/).filter(Boolean);
