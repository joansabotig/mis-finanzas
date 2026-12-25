import { cacheKey, createOfflineFetch, isNetworkError } from './offline-fetch';

const BASE = 'https://x.supabase.co/rest/v1/';

/** Cache API mínima en memoria. */
class MemoryCache {
  map = new Map<string, Response>();
  async match(k: string) { return this.map.get(k)?.clone(); }
  async put(k: string, r: Response) { this.map.set(k, r); }
  async delete(k: string) { return this.map.delete(k); }
  async keys() { return [...this.map.keys()]; }
}

describe('offline-fetch', () => {
  let cache: MemoryCache;
  let network: (url: string, init?: RequestInit) => Promise<Response>;
  let status: boolean[];
  let user = 'u1';
  let f: typeof fetch;

  beforeEach(() => {
    cache = new MemoryCache();
    status = [];
    user = 'u1';
    vi.stubGlobal('caches', { open: async () => cache });
    vi.stubGlobal('fetch', (u: string, i?: RequestInit) => network(u, i));
    f = createOfflineFetch({ userId: () => user, onStatus: (s) => status.push(s) });
  });
  afterEach(() => {
    vi.useRealTimers();
    vi.unstubAllGlobals();
  });

  const offline = async () => { throw new TypeError('Failed to fetch'); };
  const settle = () => new Promise((r) => setTimeout(r, 5));

  it('sin conexión devuelve la última copia, solo a su dueño', async () => {
    network = async () => new Response('[1]');
    await f(BASE + 'accounts?select=*');
    await settle();
    network = offline;
    expect(await (await f(BASE + 'accounts?select=*')).text()).toBe('[1]');
    expect(status).toEqual([false, true]);
    user = 'u2';
    await expect(f(BASE + 'accounts?select=*')).rejects.toThrow('Failed to fetch');
  });

  it('toma como sin conexión el 504 del service worker', async () => {
    network = async () => new Response('[1]');
    await f(BASE + 'accounts');
    await settle();
    network = async () => new Response(null, { status: 504 });
    expect(await (await f(BASE + 'accounts')).text()).toBe('[1]');
    await expect(f(BASE + 'transactions', { method: 'POST' })).rejects.toThrow('Failed to fetch');
    expect(status.at(-1)).toBe(true);
  });

  it('no guarda errores', async () => {
    network = async () => new Response('{}', { status: 401 });
    expect((await f(BASE + 'accounts')).status).toBe(401);
    await settle();
    expect(cache.map.size).toBe(0);
  });

  it('con una copia no espera más de 8 segundos', async () => {
    network = async () => new Response('[1]');
    await f(BASE + 'accounts');
    await settle();
    vi.useFakeTimers();
    network = () => new Promise(() => undefined);
    const p = f(BASE + 'accounts');
    await vi.advanceTimersByTimeAsync(8_100);
    expect(await (await p).text()).toBe('[1]');
    expect(status.at(-1)).toBe(true);
  });

  it('corta una carga de movimiento que no responde y lo informa como falta de red', async () => {
    vi.useFakeTimers();
    network = (_u, i) => new Promise((_, no) => i!.signal!.addEventListener('abort', () => no(new DOMException('x', 'AbortError'))));
    const p = f(BASE + 'transactions', { method: 'POST' });
    const check = expect(p).rejects.toThrow('Failed to fetch');
    await vi.advanceTimersByTimeAsync(15_100);
    await check;
  });

  it('claves y errores de red', () => {
    expect(cacheKey(BASE + 'transactions?offset=0&limit=1000', 'GET', null, 'u')).toBeNull();
    expect(cacheKey(BASE + 'accounts', 'POST', null, 'u')).toBeNull();
    expect(cacheKey(BASE + 'accounts', 'GET', null, null)).toBeNull();
    expect(cacheKey(BASE + 'a?x=1', 'GET', 'application/vnd.pgrst.object+json', 'u')).toBe(BASE + 'a?x=1&__copia=u.uno');
    expect(isNetworkError('TypeError: Failed to fetch')).toBe(true);
    expect(isNetworkError('permission denied')).toBe(false);
  });
});
