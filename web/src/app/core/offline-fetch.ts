/**
 * fetch para leer datos de Supabase con respaldo sin conexión: guarda la última respuesta
 * de cada consulta y, si no hay internet (o tarda demasiado), devuelve esa.
 */
export const DATA_CACHE = 'mis-finanzas-datos';

const READ_TIMEOUT = 8_000;
const WRITE_TIMEOUT = 15_000;
const MAX_ENTRIES = 80;
const MAX_LENGTH = 2_000_000;

interface Options {
  /** Dueño de los datos: cada usuario tiene sus propias copias. */
  userId: () => string | null;
  /** true cuando se usó una copia o no se pudo llegar al servidor. */
  onStatus: (offline: boolean) => void;
}

const OFFLINE_MESSAGE = 'Failed to fetch';

/**
 * El service worker de Angular no deja pasar la falta de internet como error: responde 504.
 * Los demás son de la red de Cloudflare cuando no llega a Supabase.
 */
function unreachable(status: number): boolean {
  return [502, 503, 504].includes(status) || (status >= 520 && status <= 524);
}

async function request(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const res = await fetch(input, init);
  if (unreachable(res.status)) throw new TypeError(OFFLINE_MESSAGE);
  return res;
}

export function isNetworkError(message: string | undefined): boolean {
  return /failed to fetch|networkerror|load failed|network request failed|aborterror/i.test(message ?? '');
}

/** Clave de la copia, o null si la consulta no se guarda (escrituras, exportaciones por páginas). */
export function cacheKey(url: string, method: string, accept: string | null, userId: string | null): string | null {
  if (method !== 'GET' || !userId || !url.includes('/rest/v1/') || /[?&]offset=/.test(url)) return null;
  const shape = accept?.includes('vnd.pgrst.object') ? 'uno' : 'lista';
  return `${url}${url.includes('?') ? '&' : '?'}__copia=${userId}.${shape}`;
}

function timeout<T>(ms: number, value: T): Promise<T> {
  return new Promise((resolve) => setTimeout(() => resolve(value), ms));
}

export function createOfflineFetch({ userId, onStatus }: Options): typeof fetch {
  const store = () => (typeof caches === 'undefined' ? Promise.resolve(null) : caches.open(DATA_CACHE).catch(() => null));

  async function save(key: string, res: Response) {
    const cache = await store();
    if (!cache) return;
    const body = await res.text();
    if (body.length > MAX_LENGTH) return;
    await cache.delete(key);
    await cache.put(key, new Response(body, { headers: { 'Content-Type': res.headers.get('Content-Type') ?? 'application/json' } }));
    const keys = await cache.keys();
    await Promise.all(keys.slice(0, Math.max(0, keys.length - MAX_ENTRIES)).map((k) => cache.delete(k)));
  }

  return async (input, init) => {
    const url = typeof input === 'string' ? input : input instanceof URL ? input.href : input.url;
    const method = (init?.method ?? 'GET').toUpperCase();
    const key = cacheKey(url, method, new Headers(init?.headers).get('Accept'), userId());

    if (!key) {
      // Al cargar un movimiento con mala señal no se espera para siempre: queda para subir después.
      const limited = method === 'POST' && /\/rest\/v1\/transactions(\?|$)/.test(url);
      const abort = limited ? new AbortController() : null;
      const timer = abort ? setTimeout(() => abort.abort(), WRITE_TIMEOUT) : undefined;
      try {
        const res = await request(input, abort ? { ...init, signal: abort.signal } : init);
        onStatus(false);
        return res;
      } catch (e) {
        onStatus(true);
        throw abort?.signal.aborted ? new TypeError(OFFLINE_MESSAGE) : e;
      } finally {
        clearTimeout(timer);
      }
    }

    const copy = await store().then((c) => c?.match(key, { ignoreVary: true })).catch(() => undefined);
    const live = request(input, init).then((res) => {
      if (res.status === 200) save(key, res.clone()).catch(() => undefined);
      return res;
    });
    try {
      const res = await (copy ? Promise.race([live, timeout(READ_TIMEOUT, null)]) : live);
      if (res) {
        onStatus(false);
        return res;
      }
    } catch (e) {
      if (!copy) {
        onStatus(true);
        throw e;
      }
    }
    live.catch(() => undefined);
    onStatus(true);
    return copy!;
  };
}
