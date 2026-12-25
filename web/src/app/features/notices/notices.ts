import { Component, inject, OnInit, signal } from '@angular/core';
import { RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatFormFieldModule } from '@angular/material/form-field';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSelectModule } from '@angular/material/select';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DataService } from '../../core/data.service';
import { AccountBalance, RecurringItem } from '../../core/models';
import { NoticesService, NoticesState } from '../../core/notices.service';

const DAYS = [
  { value: 0, label: 'Solo el mismo día' },
  { value: 1, label: '1 día antes y el mismo día' },
  { value: 2, label: '2 días antes y el mismo día' },
  { value: 3, label: '3 días antes y el mismo día' },
  { value: 5, label: '5 días antes y el mismo día' },
  { value: 7, label: '7 días antes y el mismo día' },
];

@Component({
  selector: 'app-notices',
  imports: [RouterLink, MatButtonModule, MatFormFieldModule, MatIconModule, MatProgressBarModule, MatSelectModule],
  template: `
    @if (loading() || busy()) { <mat-progress-bar mode="indeterminate" /> }
    <div class="page">
      <p class="muted">Te mandamos una notificación a las 9 de la mañana cuando esté por vencer un gasto fijo sin pagar o el resumen de una tarjeta.</p>

      @switch (state()) {
        @case ('on') {
          <p class="ok"><mat-icon>notifications_active</mat-icon> Activados en este dispositivo.</p>
          <div class="buttons">
            <button mat-stroked-button (click)="test()" [disabled]="busy()">Mandar uno de prueba</button>
            <button mat-button (click)="disable()" [disabled]="busy()">Desactivar</button>
          </div>
        }
        @case ('off') {
          <button mat-flat-button class="wide" (click)="enable()" [disabled]="busy()"><mat-icon>notifications</mat-icon> Activar en este dispositivo</button>
        }
        @case ('denied') {
          <p class="error">Las notificaciones están bloqueadas para esta app. Habilitalas en Chrome → Configuración del sitio → Notificaciones y volvé a entrar.</p>
        }
        @case ('unsupported') {
          <p class="error">Este navegador no permite avisos. En Android, abrí la app desde Chrome; en iPhone, agregala primero a la pantalla de inicio.</p>
        }
      }
      @if (error()) { <p class="error">{{ error() }}</p> }

      <div class="section-title">Cuándo avisar</div>
      <mat-form-field appearance="outline" subscriptSizing="dynamic" class="wide">
        <mat-select aria-label="Cuándo avisar" [value]="days()" (selectionChange)="setDays($event.value)">
          @for (d of options; track d.value) { <mat-option [value]="d.value">{{ d.label }}</mat-option> }
        </mat-select>
      </mat-form-field>

      @if (missing().length || cards().length) {
        <div class="section-title">Sin día de vencimiento</div>
        <p class="muted small">De estos no te podemos avisar. Poné qué día del mes vence cada uno (de 1 a 31): se guarda solo.</p>
        <div class="rows">
          @for (r of missing(); track r.id) {
            <label class="row">
              <mat-icon [class.muted]="!r.due_day" [class.pos]="r.due_day">{{ r.due_day ? 'check_circle' : 'event_repeat' }}</mat-icon>
              <span class="grow main">{{ r.name }}</span>
              <span class="muted">Día</span>
              <input class="day" type="text" inputmode="numeric" maxlength="2" autocomplete="off" [attr.aria-label]="'Día de vencimiento de ' + r.name" [value]="r.due_day ?? ''" (change)="setDueDay(r, day)" #day />
            </label>
          }
          @for (c of cards(); track c.id) {
            <a class="row" [routerLink]="['/cuentas', c.id]"><mat-icon class="muted">credit_card</mat-icon><span class="grow main">{{ c.name }}</span><mat-icon class="muted">chevron_right</mat-icon></a>
          }
        </div>
      } @else if (!loading()) {
        <p class="muted small">Todos tus gastos fijos y tarjetas tienen día de vencimiento.</p>
      }
    </div>
  `,
  styles: `
    .ok { display: flex; align-items: center; gap: 8px; color: #1b873f; }
    .buttons { display: flex; flex-wrap: wrap; gap: 8px; }
    .wide { width: 100%; }
    .day { width: 44px; padding: 8px 4px; border: 1px solid var(--mat-sys-outline); border-radius: 8px; background: none; color: inherit; font: inherit; text-align: center; }
    .small { font: var(--mat-sys-body-small); }
  `,
})
export class Notices implements OnInit {
  private readonly data = inject(DataService);
  private readonly notices = inject(NoticesService);
  private readonly snack = inject(MatSnackBar);
  protected readonly options = DAYS;

  protected readonly state = signal<NoticesState | null>(null);
  protected readonly days = signal(3);
  protected readonly missing = signal<RecurringItem[]>([]);
  protected readonly cards = signal<AccountBalance[]>([]);
  protected readonly loading = signal(true);
  protected readonly busy = signal(false);
  protected readonly error = signal<string | null>(null);

  async ngOnInit() {
    try {
      const [items, accounts, days] = await Promise.all([this.data.recurringItems(), this.data.accountBalances(), this.data.notifyDays()]);
      this.missing.set(items.filter((r) => r.kind === 'expense' && !r.due_day));
      this.cards.set(accounts.filter((a) => a.type === 'credit_card' && (!a.closing_day || !a.due_day)));
      this.days.set(days);
      this.state.set(await this.notices.state());
    } catch (e) {
      this.fail(e);
      this.state.set('off');
    } finally {
      this.loading.set(false);
    }
  }

  protected async setDueDay(item: RecurringItem, input: HTMLInputElement) {
    const text = input.value.trim();
    const day = Number(text);
    if (!text && !item.due_day) return;
    if (!/^\d+$/.test(text) || day < 1 || day > 31) {
      input.value = String(item.due_day ?? '');
      this.snack.open('Poné un día entre 1 y 31.', undefined, { duration: 3000 });
      return;
    }
    try {
      await this.data.setDueDay(item.id, day);
      // La fila queda a la vista, con tilde, por si hay que corregirla.
      this.missing.update((rows) => rows.map((r) => (r.id === item.id ? { ...r, due_day: day } : r)));
    } catch (e) {
      input.value = String(item.due_day ?? '');
      this.snack.open('No se pudo guardar: ' + (e as Error).message, 'OK', { duration: 6000 });
    }
  }

  private fail(e: unknown) {
    const msg = (e as Error).message;
    this.error.set(
      /push_subscription|notify_days|send_test_notice/.test(msg)
        ? 'Falta aplicar la migración 7 en Supabase (ver SETUP.md §11).'
        : Notification.permission === 'denied'
          ? 'No diste permiso para mandarte notificaciones.'
          : 'No se pudo: ' + msg,
    );
  }

  private async run(action: () => Promise<void>, done: string) {
    this.error.set(null);
    this.busy.set(true);
    try {
      await action();
      this.snack.open(done, undefined, { duration: 4000 });
    } catch (e) {
      this.fail(e);
    } finally {
      this.busy.set(false);
    }
  }

  protected async enable() {
    await this.run(() => this.notices.enable(), 'Avisos activados');
    this.state.set(await this.notices.state().catch(() => 'off' as const));
  }

  protected async disable() {
    await this.run(() => this.notices.disable(), 'Avisos desactivados en este dispositivo');
    this.state.set(await this.notices.state().catch(() => 'off' as const));
  }

  protected test() {
    return this.run(() => this.data.sendTestNotice(), 'Enviado: te tiene que llegar en unos segundos');
  }

  protected setDays(value: number) {
    const before = this.days();
    this.days.set(value);
    return this.run(async () => {
      try {
        await this.data.setNotifyDays(value);
      } catch (e) {
        this.days.set(before);
        throw e;
      }
    }, 'Guardado');
  }
}
