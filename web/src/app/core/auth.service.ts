import { Injectable, inject, signal } from '@angular/core';
import { Session } from '@supabase/supabase-js';
import { DATA_CACHE } from './offline-fetch';
import { OutboxService } from './outbox.service';
import { SupabaseService } from './supabase.service';

/** Traduce los errores más comunes de Supabase Auth. */
export function friendlyAuthError(message: string): string {
  if (/invalid login credentials/i.test(message)) return 'Email o contraseña incorrectos.';
  if (/email not confirmed/i.test(message)) return 'Todavía no confirmaste tu email: revisá tu casilla (y la carpeta de spam).';
  if (/signups? not allowed|signup is disabled/i.test(message)) return 'El registro de nuevos usuarios está cerrado por ahora.';
  if (/provider is not enabled/i.test(message)) return 'El inicio con Google todavía no está habilitado.';
  if (/password should be at least|weak password/i.test(message)) return 'La contraseña es muy débil: usá al menos 8 caracteres.';
  if (/user already registered/i.test(message)) return 'Ya existe una cuenta con ese email: iniciá sesión.';
  if (/rate limit|too many/i.test(message)) return 'Demasiados intentos seguidos. Esperá unos minutos y probá de nuevo.';
  if (/invalid email|unable to validate email/i.test(message)) return 'El email no es válido.';
  if (/same.*password|different from the old/i.test(message)) return 'La contraseña nueva tiene que ser distinta de la anterior.';
  if (/captcha/i.test(message)) return 'Falló la verificación anti-bots. Esperá unos segundos y probá de nuevo.';
  return message;
}

@Injectable({ providedIn: 'root' })
export class AuthService {
  private readonly sb = inject(SupabaseService);
  private readonly outbox = inject(OutboxService);
  readonly session = signal<Session | null>(null);
  /** true cuando el usuario entró desde un link de "olvidé mi contraseña". */
  readonly recovering = signal(false);
  readonly ready: Promise<void>;

  constructor() {
    const auth = this.sb.client.auth;
    this.ready = this.sb.isConfigured
      ? this.sb.currentSession().then((s) => this.setSession(s))
      : Promise.resolve();
    auth.onAuthStateChange((event, session) => {
      // Sin internet no se puede renovar la sesión y Supabase avisa "sin sesión", pero sigue guardada.
      this.setSession(session ?? (event === 'SIGNED_OUT' ? null : this.sb.storedSession()));
      if (event === 'PASSWORD_RECOVERY') this.recovering.set(true);
      // Al salir no quedan copias de los datos en el dispositivo.
      if (event === 'SIGNED_OUT' && typeof caches !== 'undefined') caches.delete(DATA_CACHE).catch(() => undefined);
    });
  }

  private setSession(session: Session | null) {
    this.session.set(session);
    this.outbox.setUser(session?.user.id ?? null);
  }

  private redirect(path = '/') {
    return location.origin + path;
  }

  async signIn(email: string, password: string, captchaToken?: string): Promise<string | null> {
    const { error } = await this.sb.client.auth.signInWithPassword({ email, password, options: { captchaToken } });
    return error ? friendlyAuthError(error.message) : null;
  }

  /** Devuelve null si quedó logueado, 'confirm' si hay que confirmar el email, o un mensaje de error. */
  async signUp(email: string, password: string, captchaToken?: string): Promise<string | 'confirm' | null> {
    const { data, error } = await this.sb.client.auth.signUp({
      email,
      password,
      options: { emailRedirectTo: this.redirect('/'), captchaToken },
    });
    if (error) return friendlyAuthError(error.message);
    // Si el email ya existía, Supabase no da error (para no revelar cuentas) pero devuelve un usuario sin identidades.
    if (data.user && data.user.identities?.length === 0) return 'Ya existe una cuenta con ese email: iniciá sesión o recuperá tu contraseña.';
    return data.session ? null : 'confirm';
  }

  async signInWithGoogle(): Promise<string | null> {
    const { error } = await this.sb.client.auth.signInWithOAuth({
      provider: 'google',
      options: { redirectTo: this.redirect('/'), queryParams: { prompt: 'select_account' } },
    });
    return error ? friendlyAuthError(error.message) : null;
  }

  async sendPasswordReset(email: string, captchaToken?: string): Promise<string | null> {
    const { error } = await this.sb.client.auth.resetPasswordForEmail(email, {
      redirectTo: this.redirect('/restablecer'),
      captchaToken,
    });
    return error ? friendlyAuthError(error.message) : null;
  }

  // ---------- Verificación en dos pasos (TOTP: Google Authenticator, Authy, 1Password…) ----------

  /** true si el usuario tiene la verificación activada pero esta sesión todavía no ingresó el código. */
  async needsSecondFactor(): Promise<boolean> {
    if (!navigator.onLine) return this.storedNeedsSecondFactor();
    const live = this.sb.client.auth.mfa
      .getAuthenticatorAssuranceLevel()
      .then(({ data }) => (data ? data.nextLevel === 'aal2' && data.currentLevel !== 'aal2' : null))
      .catch(() => null);
    const wait = new Promise<null>((resolve) => setTimeout(() => resolve(null), 8_000));
    return (await Promise.race([live, wait])) ?? this.storedNeedsSecondFactor();
  }

  /** Lo mismo, mirando solo la sesión guardada (sin internet). */
  private storedNeedsSecondFactor(): boolean {
    const s = this.sb.storedSession();
    if (!s?.user.factors?.some((f) => f.status === 'verified')) return false;
    try {
      const payload = s.access_token.split('.')[1].replace(/-/g, '+').replace(/_/g, '/');
      return (JSON.parse(atob(payload)) as { aal?: string }).aal !== 'aal2';
    } catch {
      return true;
    }
  }

  /** Factores TOTP ya verificados (activos). */
  async totpFactors(): Promise<{ id: string; friendly_name?: string; created_at: string }[]> {
    const { data, error } = await this.sb.client.auth.mfa.listFactors();
    if (error) throw new Error(friendlyAuthError(error.message));
    return data.totp;
  }

  /** Empieza a activar: devuelve el QR (data URI) y la clave para cargar a mano. */
  async enrollTotp(): Promise<{ factorId: string; qr: string; secret: string }> {
    // Si quedó un intento anterior sin terminar, se descarta.
    const { data: list } = await this.sb.client.auth.mfa.listFactors();
    for (const f of list?.all ?? []) {
      if (f.factor_type === 'totp' && f.status !== 'verified') await this.sb.client.auth.mfa.unenroll({ factorId: f.id });
    }
    const { data, error } = await this.sb.client.auth.mfa.enroll({
      factorType: 'totp',
      friendlyName: `Mis Finanzas ${new Date().toISOString().slice(0, 10)}`,
      issuer: 'Mis Finanzas',
    });
    if (error) throw new Error(friendlyAuthError(error.message));
    return { factorId: data.id, qr: data.totp.qr_code, secret: data.totp.secret };
  }

  /** Verifica un código de 6 dígitos (para terminar de activar o al iniciar sesión). */
  async verifyTotp(factorId: string, code: string): Promise<string | null> {
    const { error } = await this.sb.client.auth.mfa.challengeAndVerify({ factorId, code: code.replace(/\s/g, '') });
    if (!error) return null;
    return /invalid|expired/i.test(error.message) ? 'El código no es válido o ya venció. Probá con el que muestra ahora la app.' : friendlyAuthError(error.message);
  }

  async disableTotp(factorId: string): Promise<string | null> {
    const { error } = await this.sb.client.auth.mfa.unenroll({ factorId });
    return error ? friendlyAuthError(error.message) : null;
  }

  async updatePassword(password: string): Promise<string | null> {
    const { error } = await this.sb.client.auth.updateUser({ password });
    if (!error) this.recovering.set(false);
    return error ? friendlyAuthError(error.message) : null;
  }

  async signOut(): Promise<string | null> {
    const { error } = await this.sb.client.auth.signOut();
    return error && this.sb.storedSession() ? 'Necesitás conexión a internet para cerrar la sesión.' : null;
  }
}
