import { computed, inject, Injectable, signal } from '@angular/core';
import { isNetworkError } from './offline-fetch';
import { SupabaseService } from './supabase.service';
import { alreadySaved, NewTransaction, PendingEntry } from './util/pending';

const KEY = 'mis-finanzas.pendientes';
const RETRY_EVERY = 60_000;

function read(): PendingEntry[] {
  try {
    const list = JSON.parse(localStorage.getItem(KEY) ?? '[]');
    return Array.isArray(list) ? list : [];
  } catch {
    return [];
  }
}

/**
 * Movimientos cargados sin internet. Quedan en el dispositivo y se suben solos al volver la
 * conexión. Cada fila lleva su id desde el principio: si un envío llegó pero la respuesta se
 * perdió, el reintento choca con la clave y no se duplica.
 */
@Injectable({ providedIn: 'root' })
export class OutboxService {
  private readonly sb = inject(SupabaseService);
  private readonly all = signal(read());

  /** Las del usuario de la sesión (en el dispositivo puede haber de otro). */
  readonly entries = computed(() => {
    this.user();
    const id = this.sb.storedSession()?.user.id;
    return this.all().filter((e) => e.userId === id);
  });
  readonly count = computed(() => this.entries().length);
  readonly failed = computed(() => this.entries().filter((e) => e.error).length);
  /** Cambia cuando conviene volver a leer los datos (se subió algo o volvió internet). */
  readonly refresh = signal(0);
  readonly syncing = signal(false);

  /** Se actualiza al entrar o salir, para recalcular `entries`. */
  private readonly user = signal<string | null>(null);

  setUser(id: string | null) {
    this.user.set(id);
  }

  /** Guarda en el dispositivo. Lanza un error si el navegador no deja (así no se pierde en silencio). */
  add(rows: NewTransaction[]) {
    const userId = this.sb.storedSession()?.user.id;
    if (!userId) throw new Error('No hay sesión iniciada.');
    this.write([...read(), { id: crypto.randomUUID(), userId, createdAt: new Date().toISOString(), rows }]);
  }

  discard(id: string) {
    this.write(read().filter((e) => e.id !== id));
  }

  /** Conecta los momentos en que vale la pena intentar subir. Se llama una vez, al abrir la app. */
  start(onUploaded: (count: number) => void) {
    const run = async () => {
      const n = await this.flush();
      if (n) onUploaded(n);
    };
    window.addEventListener('online', async () => {
      await run();
      this.refresh.update((n) => n + 1);
    });
    window.addEventListener('storage', (e) => {
      if (e.key === KEY) this.all.set(read());
    });
    document.addEventListener('visibilitychange', () => {
      if (document.visibilityState === 'visible') run();
    });
    setInterval(() => {
      if (this.count() > this.failed()) run();
    }, RETRY_EVERY);
    run();
  }

  /** Sube lo pendiente y devuelve cuántos movimientos (o compras) se subieron. */
  async flush(retryFailed = false): Promise<number> {
    if (!this.entries().length || !navigator.onLine) return 0;
    // Una sola pestaña a la vez.
    if (navigator.locks) {
      return navigator.locks.request('mis-finanzas-subir', { ifAvailable: true }, (lock) => (lock ? this.upload(retryFailed) : 0));
    }
    return this.syncing() ? 0 : this.upload(retryFailed);
  }

  private async upload(retryFailed: boolean): Promise<number> {
    this.syncing.set(true);
    let done = 0;
    try {
      const userId = this.sb.storedSession()?.user.id;
      for (const entry of read().filter((e) => e.userId === userId && (retryFailed || !e.error))) {
        const { error, status } = await this.sb.db.from('transactions').insert(entry.rows);
        if (!error || alreadySaved(error)) {
          this.discard(entry.id);
          done++;
        } else if (isNetworkError(error.message) || status === 401 || status === 429 || status >= 500) {
          break; // Problema pasajero: se reintenta más tarde.
        } else {
          this.write(read().map((e) => (e.id === entry.id ? { ...e, error: error.message } : e)));
        }
      }
    } finally {
      this.syncing.set(false);
    }
    if (done) this.refresh.update((n) => n + 1);
    return done;
  }

  private write(list: PendingEntry[]) {
    localStorage.setItem(KEY, JSON.stringify(list));
    this.all.set(list);
  }
}
