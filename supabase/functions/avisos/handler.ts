import { sendPush, type Subscription, type VapidKeys } from './webpush.ts';

export interface Notice {
  title: string;
  body: string;
  url: string;
  tag: string;
}

/** Formato que entiende el service worker de Angular. */
export function toPayload(n: Notice): string {
  return JSON.stringify({
    notification: {
      title: n.title,
      body: n.body,
      tag: n.tag,
      icon: '/icons/icon-192x192.png',
      badge: '/icons/badge-96x96.png',
      lang: 'es-AR',
      data: { onActionClick: { default: { operation: 'navigateLastFocusedOrOpen', url: n.url } } },
    },
  });
}

async function sameSecret(a: string, b: string): Promise<boolean> {
  const digest = async (s: string) => new Uint8Array(await crypto.subtle.digest('SHA-256', new TextEncoder().encode(s)));
  const [x, y] = await Promise.all([digest(a), digest(b)]);
  return x.reduce((diff, v, i) => diff | (v ^ y[i]), 0) === 0;
}

const json = (body: unknown, status = 200) =>
  new Response(JSON.stringify(body), { status, headers: { 'Content-Type': 'application/json' } });

/**
 * La llama solo la base de datos (private.send_notice, migración 7) con la clave compartida.
 * No lee ni guarda datos: cifra el aviso y lo manda a cada dispositivo.
 */
export async function handle(req: Request, env: { secret: string; keys: VapidKeys }): Promise<Response> {
  if (!env.secret || !env.keys.privateKey) return json({ error: 'Faltan los secretos de la función' }, 500);
  if (req.method !== 'POST' || !(await sameSecret(req.headers.get('x-avisos-secret') ?? '', env.secret))) {
    return json({ error: 'No autorizado' }, 401);
  }
  const { subscriptions, notice } = (await req.json()) as { subscriptions: Subscription[]; notice: Notice };
  const payload = toPayload(notice);
  const results = await Promise.all(subscriptions.map(async (s) => ({ s, status: await sendPush(s, payload, env.keys) })));
  return json({
    sent: results.filter((r) => r.status >= 200 && r.status < 300).length,
    failed: results.filter((r) => r.status < 200 || r.status >= 300).map((r) => r.status),
    // La app se desinstaló o se quitó el permiso: la base da de baja estos dispositivos.
    gone: results.filter((r) => r.status === 404 || r.status === 410).map((r) => r.s.endpoint),
  });
}
