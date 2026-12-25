#!/usr/bin/env node
// Prepara los E2E contra una URL ya desplegada: elige la URL, enmascara lo secreto y comprueba que responde.
// Ningún mensaje de este script repite la URL secreta ni las credenciales.
// Variables: URL_INPUT, URL_SECRETA, E2E_HTTP_USER, E2E_HTTP_PASSWORD, E2E_LOGIN_USER, E2E_LOGIN_PASSWORD, PERMITIR_SIN_URL
// Salidas: url (vacía si falta y se permite) y secretos (true si el job ha recibido alguno).
import { setTimeout as esperar } from 'node:timers/promises';
import { pathToFileURL } from 'node:url';
import { error, mascara, setOutputs, warning } from './lib/actions.mjs';

export function elegirUrl({ input = '', secreto = '', permitirFalta = false }) {
  const texto = input.trim() || secreto.trim();
  if (!texto) {
    if (permitirFalta) return null;
    throw new Error('Falta la URL de los E2E. Crea en el repo la variable o el secreto E2E_BASE_URL con la dirección de staging o de producción y pásala al workflow (input base-url o secreto E2E_BASE_URL). En un PR desde un fork, GitHub no entrega los secretos.');
  }
  const u = URL.canParse(texto) ? new URL(texto) : null;
  if (!u || !/^https?:$/.test(u.protocol)) throw new Error('La URL de los E2E no es una dirección http(s) válida.');
  if (u.username || u.password) throw new Error('La URL de los E2E lleva usuario o clave dentro. Usa los secretos E2E_HTTP_USER y E2E_HTTP_PASSWORD.');
  if (u.search || u.hash) throw new Error('La URL de los E2E no puede llevar parámetros ni ancla.');
  // La ruta se conserva: un staging puede vivir en una subcarpeta.
  return { url: u.pathname === '/' ? u.origin : u.href, secreta: !input.trim() };
}

function pareja(env, tipo) {
  const [usuario, clave] = [env[`E2E_${tipo}_USER`], env[`E2E_${tipo}_PASSWORD`]];
  if (!usuario && !clave) return null;
  if (!usuario || !clave) throw new Error(`Falta el secreto E2E_${tipo}_${usuario ? 'PASSWORD' : 'USER'}: usuario y clave van juntos.`);
  return { usuario, clave };
}
export const credenciales = (env) => ({ http: pareja(env, 'HTTP'), login: pareja(env, 'LOGIN') });

const basica = ({ usuario, clave }) => Buffer.from(`${usuario}:${clave}`).toString('base64');

// GitHub ya tapa cada secreto tal cual; aquí se añaden las formas en las que puede aparecer transformado.
export function mascaras(destino, { http, login }) {
  const valores = [http, login].filter(Boolean).flatMap((c) => [c.usuario, c.clave]);
  const formas = valores.flatMap((v) => [...v.split(/\r?\n/), encodeURIComponent(v)]);
  if (http) formas.push(basica(http));
  if (destino?.secreta) formas.push(destino.url, new URL(destino.url).host);
  return [...new Set(formas.filter((v) => v.trim()))];
}

export async function comprobar(url, http, { intentos = 4, pausa = 5000 } = {}) {
  const headers = http ? { authorization: `Basic ${basica(http)}` } : {};
  for (let i = 1; ; i += 1) {
    let fallo;
    try {
      const r = await fetch(url, { headers, signal: AbortSignal.timeout(30_000) });
      await r.body?.cancel();
      if (r.status === 401) {
        throw new Error(http
          ? 'La URL responde 401: no acepta E2E_HTTP_USER y E2E_HTTP_PASSWORD.'
          : 'La URL responde 401: pide autenticación básica. Crea los secretos E2E_HTTP_USER y E2E_HTTP_PASSWORD y pásalos al workflow.', { cause: 'definitivo' });
      }
      if (r.status < 500) return r.status;
      fallo = `La URL de los E2E responde con un error del servidor (${r.status}).`;
    } catch (e) {
      if (e.cause === 'definitivo') throw e;
      // Solo el código: el mensaje completo de fetch puede llevar la dirección.
      fallo = `La URL de los E2E no responde (${e.cause?.code ?? e.name}).`;
    }
    if (i >= intentos) throw new Error(fallo);
    await esperar(pausa);
  }
}

async function main() {
  const e = process.env;
  const cred = credenciales(e);
  const destino = elegirUrl({ input: e.URL_INPUT, secreto: e.URL_SECRETA, permitirFalta: e.PERMITIR_SIN_URL === 'true' });
  mascaras(destino, cred).forEach(mascara);
  if (!destino) {
    warning('No hay URL para los E2E: no se prueba nada. Se permite por allow-missing-url.');
    setOutputs({ url: '', secretos: 'false' });
    return;
  }
  const estado = await comprobar(destino.url, cred.http);
  if (estado === 403) warning('La URL responde 403 a este servidor. Si los tests fallan, mira si el hosting bloquea las direcciones de GitHub.');
  setOutputs({ url: destino.url, secretos: String(destino.secreta || Boolean(cred.http || cred.login)) });
}

if (import.meta.url === pathToFileURL(process.argv[1] ?? '').href) {
  try {
    await main();
  } catch (err) {
    error(err.message);
    process.exitCode = 1;
  }
}
