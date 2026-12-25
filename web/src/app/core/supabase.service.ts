import { Injectable, signal } from '@angular/core';
import { createClient, Session, SupabaseClient } from '@supabase/supabase-js';
import { environment } from '../../environments/environment';
import { createOfflineFetch } from './offline-fetch';

const SESSION_WAIT = 8_000;

@Injectable({ providedIn: 'root' })
export class SupabaseService {
  readonly isConfigured =
    !environment.supabaseUrl.includes('TU_PROYECTO') && !environment.supabaseAnonKey.startsWith('TU_');

  /** true cuando lo que se ve sale de la copia guardada en el dispositivo. */
  readonly offline = signal(!navigator.onLine);

  private readonly storageKey = `sb-${new URL(environment.supabaseUrl).hostname.split('.')[0]}-auth-token`;

  /** Login y sesión. */
  readonly client: SupabaseClient = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
    // PKCE: los links de confirmación, Google y recuperación vuelven con ?code=… y la sesión se arma sola.
    auth: { persistSession: true, autoRefreshToken: true, detectSessionInUrl: true, flowType: 'pkce', storageKey: this.storageKey },
  });

  /**
   * Datos. Va aparte del login porque ese cliente, con la sesión vencida y sin internet,
   * espera medio minuto antes de cada consulta; este usa la sesión guardada y sigue.
   */
  readonly db: SupabaseClient = createClient(environment.supabaseUrl, environment.supabaseAnonKey, {
    accessToken: () => this.accessToken(),
    global: {
      fetch: createOfflineFetch({
        userId: () => this.storedSession()?.user.id ?? null,
        onStatus: (offline) => this.offline.set(offline),
      }),
    },
  });

  constructor() {
    window.addEventListener('offline', () => this.offline.set(true));
  }

  /** Sesión guardada en el dispositivo, aunque esté vencida (sin internet no se puede renovar). */
  storedSession(): Session | null {
    try {
      const s = JSON.parse(localStorage.getItem(this.storageKey) ?? 'null') as Session | null;
      return s?.access_token && s.user?.id ? s : null;
    } catch {
      return null;
    }
  }

  /** La sesión al día; si no se puede renovar por falta de conexión, la guardada. */
  async currentSession(): Promise<Session | null> {
    if (!navigator.onLine) {
      const stored = this.storedSession();
      if (stored) return stored;
    }
    const live = this.client.auth
      .getSession()
      .then(({ data }) => data.session)
      .catch(() => null);
    const wait = new Promise<null>((resolve) => setTimeout(() => resolve(null), SESSION_WAIT));
    // Si la sesión dejó de ser válida, el cliente de login ya la borró y storedSession() da null.
    return (await (this.storedSession() ? Promise.race([live, wait]) : live)) ?? this.storedSession();
  }

  private async accessToken(): Promise<string | null> {
    return (await this.currentSession())?.access_token ?? null;
  }
}
