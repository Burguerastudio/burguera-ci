// Acceso a previews de Vercel protegidas. El secreto solo viaja al host de la preview y nunca se imprime.

const ES_LOGIN = (url) => /(^|\.)vercel\.com$/.test(new URL(url).hostname);

function parseCookie(linea, host) {
  const [par, ...attrs] = linea.split(';').map((x) => x.trim());
  const corte = par.indexOf('=');
  const get = (n) => attrs.find((a) => a.toLowerCase().startsWith(`${n}=`))?.slice(n.length + 1);
  const has = (n) => attrs.some((a) => a.toLowerCase() === n);
  const ss = (get('samesite') ?? 'lax').toLowerCase();
  return {
    name: par.slice(0, corte),
    value: par.slice(corte + 1),
    domain: host,
    path: get('path') ?? '/',
    expires: -1,
    httpOnly: has('httponly'),
    secure: has('secure'),
    sameSite: ss === 'none' ? 'None' : ss === 'strict' ? 'Strict' : 'Lax',
  };
}

// Cambia el secreto por la cookie de acceso, para no repartir el secreto entre navegador, informes y trazas.
export async function bypassCookies(base, secret) {
  const res = await fetch(base, {
    redirect: 'manual',
    headers: { 'x-vercel-protection-bypass': secret, 'x-vercel-set-bypass-cookie': 'true' },
  });
  await res.body?.cancel();
  const destino = res.headers.get('location');
  if (res.status === 401 || res.status === 403 || (destino && ES_LOGIN(new URL(destino, base)))) {
    throw new Error('La preview no acepta el secreto de bypass de Vercel. Revisa que sea el de ese proyecto.');
  }
  return res.headers.getSetCookie().map((c) => parseCookie(c, new URL(base).hostname));
}

export const toStorageState = (cookies) => ({ cookies, origins: [] });

export async function isProtected(base) {
  const res = await fetch(base, { redirect: 'manual' });
  await res.body?.cancel();
  const destino = res.headers.get('location');
  return res.status === 401 || Boolean(destino && ES_LOGIN(new URL(destino, base)));
}

// fetch para la web bajo prueba: sigue redirecciones y solo manda el secreto al origen de la preview.
export function siteFetch(base, secret) {
  const { origin } = new URL(base);
  return async (ruta) => {
    let url = new URL(ruta, `${origin}/`);
    for (let salto = 0; salto < 6; salto += 1) {
      const headers = secret && url.origin === origin ? { 'x-vercel-protection-bypass': secret } : {};
      const res = await fetch(url, { redirect: 'manual', headers, signal: AbortSignal.timeout(30_000) });
      const destino = res.headers.get('location');
      if (res.status < 300 || res.status >= 400 || !destino) return { status: res.status, url: url.href, body: await res.text() };
      await res.body?.cancel();
      url = new URL(destino, url);
    }
    throw new Error(`Demasiadas redirecciones en ${ruta}`);
  };
}
