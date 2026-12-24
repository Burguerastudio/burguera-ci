// Decide qué URL se prueba: preview_url, el deployment de Vercel del commit o el build local.
// Se ejecuta desde actions/github-script, que aporta el cliente ya autenticado (permiso deployments: read):
// así el script no maneja ningún token.
// Salidas: url (vacía si toca levantar el build local), environment, needs-local, storage-state.
import { writeFileSync } from 'node:fs';
import { join } from 'node:path';
import { setTimeout as esperar } from 'node:timers/promises';
import { setOutputs, warning } from './lib/actions.mjs';
import { bypassCookies, isProtected, toStorageState } from './lib/vercel.mjs';

const MIN = 60_000;
const PAUSA = 10_000;

export function plan({ previewUrl, waitForVercel }) {
  if (previewUrl) {
    if (!URL.canParse(previewUrl) || !/^https?:$/.test(new URL(previewUrl).protocol)) throw new Error('preview_url no es una URL http(s) válida.');
    const { origin, hostname } = new URL(previewUrl);
    return { mode: 'given', url: origin, environment: hostname.endsWith('.vercel.app') ? 'preview' : 'production' };
  }
  return { mode: waitForVercel ? 'vercel' : 'local' };
}

// deployments: del más nuevo al más antiguo, cada uno con sus statuses (el último primero).
// Vercel llama al entorno "Preview" o, si el repo tiene varios proyectos, "Preview – proyecto".
export function pickDeployment(deployments, proyecto = '', preferido = null) {
  const tipo = (d) => (/^production/i.test(d.environment) ? 'production' : 'preview');
  const nombre = (d) => d.environment.split(/\s[–-]\s/)[1] ?? '';
  const mios = deployments
    .filter((d) => d.creator?.login?.startsWith('vercel') && d.environment.toLowerCase().includes(proyecto.toLowerCase()))
    .filter((d) => !preferido || tipo(d) === preferido);
  if (!mios.length) return { state: 'waiting' };
  const proyectos = [...new Set(mios.map(nombre))];
  if (proyectos.length > 1) return { state: 'ambiguous', projects: proyectos };
  const [d] = mios;
  const ok = d.statuses.find((s) => s.state === 'success' && s.environment_url);
  if (ok) return { state: 'ready', url: new URL(ok.environment_url).origin, environment: tipo(d) };
  return { state: ['failure', 'error'].includes(d.statuses[0]?.state) ? 'failed' : 'waiting' };
}

async function consultar(github, { owner, repo, sha }) {
  try {
    const { data } = await github.rest.repos.listDeployments({ owner, repo, sha, per_page: 30 });
    return await Promise.all(data.map(async (d) => {
      const { data: statuses } = await github.rest.repos.listDeploymentStatuses({ owner, repo, deployment_id: d.id, per_page: 30 });
      return { ...d, statuses };
    }));
  } catch (e) {
    if ([401, 403, 404].includes(e.status)) throw new Error('No se pueden leer los deployments. El workflow llamador necesita el permiso "deployments: read".');
    warning('Fallo puntual de la API de GitHub; se reintenta.');
    return null;
  }
}

async function esperarVercel(github, { owner, repo, sha, minutos, proyecto, preferido }) {
  const inicio = Date.now();
  let visto = false;
  console.log(`Esperando el deployment de Vercel del commit ${sha.slice(0, 7)} (máximo ${minutos} min).`);
  for (;;) {
    const lista = await consultar(github, { owner, repo, sha });
    const pasado = Date.now() - inicio;
    if (lista) {
      // Tras fusionar puede existir ya la preview del mismo commit: se da margen a que aparezca producción.
      const r = pickDeployment(lista, proyecto, pasado < 2 * MIN ? preferido : null);
      if (r.state === 'ready') return r;
      if (r.state === 'failed') throw new Error('El deployment de Vercel ha fallado. Mira el log en Vercel.');
      if (r.state === 'ambiguous') throw new Error(`Hay varios proyectos de Vercel en este repo (${r.projects.join(', ')}). Indica cuál con vercel-project.`);
      visto ||= lista.some((d) => d.creator?.login?.startsWith('vercel'));
    }
    if (!visto && pasado > 5 * MIN) throw new Error('Vercel no ha creado ningún deployment para este commit en 5 minutos. Si el repo no está conectado a Vercel, usa wait-for-vercel: false.');
    if (pasado > minutos * MIN) throw new Error(`El deployment de Vercel no está listo tras ${minutos} minutos.`);
    await esperar(PAUSA);
  }
}

export async function main({ github, context }) {
  const e = process.env;
  let r = plan({ previewUrl: e.PREVIEW_URL, waitForVercel: e.WAIT_FOR_VERCEL === 'true' });
  if (r.mode === 'local') {
    setOutputs({ url: '', environment: 'local', 'needs-local': 'true', 'storage-state': '' });
    return;
  }
  if (r.mode === 'vercel') {
    r = await esperarVercel(github, {
      ...context.repo,
      // En un PR, github.sha es el commit de fusión y Vercel despliega la cabeza de la rama.
      sha: context.payload.pull_request?.head.sha ?? context.sha,
      minutos: Number(e.WAIT_TIMEOUT_MINUTES) || 15,
      proyecto: e.VERCEL_PROJECT ?? '',
      preferido: context.eventName === 'push' ? 'production' : 'preview',
    });
  }
  let storage = '';
  if (e.VERCEL_BYPASS) {
    const cookies = await bypassCookies(r.url, e.VERCEL_BYPASS);
    if (e.GITHUB_ACTIONS) for (const c of cookies) console.log(`::add-mask::${c.value}`);
    storage = join(e.RUNNER_TEMP, 'vercel-storage-state.json');
    writeFileSync(storage, JSON.stringify(toStorageState(cookies)), { mode: 0o600 });
  } else if (await isProtected(r.url)) {
    throw new Error('La preview de Vercel está protegida. Pasa el secreto VERCEL_AUTOMATION_BYPASS_SECRET al workflow.');
  }
  setOutputs({ url: r.url, environment: r.environment, 'needs-local': 'false', 'storage-state': storage });
}
