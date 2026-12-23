import { Component, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { MatButtonModule } from '@angular/material/button';
import { MatButtonToggleModule } from '@angular/material/button-toggle';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { DataService } from '../../core/data.service';
import { Category, CATEGORY_GROUPS, TransactionRow } from '../../core/models';
import { RateService } from '../../core/rate.service';
import { addMonths, currentMonth, isMonth, monthLabel, monthRange } from '../../core/util/dates';
import { isFiltered, isSelected, SELECT_ALL, SELECT_NONE, Selection, toggleSelected } from '../../core/util/selection';
import { Bar, BarList } from '../../shared/bar-list';
import { MoneyPipe } from '../../shared/money.pipe';
import { AveragesReport } from './averages';

type View = 'cat' | 'grp' | 'acc';
/** Cada lista de Reportes guarda su propia selección; 'inc' son las categorías de ingresos. */
type ListId = View | 'inc';

const MONTHS_BACK = 6;

@Component({
  selector: 'app-reports',
  imports: [AveragesReport, BarList, RouterLink, MoneyPipe, MatButtonModule, MatButtonToggleModule, MatIconModule, MatProgressBarModule],
  template: `
    @if (loading() && !averages()) { <mat-progress-bar mode="indeterminate" /> }
    <div class="page">
      <mat-button-toggle-group class="view" [value]="averages() ? 'promedio' : 'mes'" (change)="setMode($event.value)">
        <mat-button-toggle value="mes">Por mes</mat-button-toggle>
        <mat-button-toggle value="promedio">Promedio habitual</mat-button-toggle>
      </mat-button-toggle-group>

      @if (averages()) {
        <app-averages />
      } @else {
      <div class="month">
        <button mat-icon-button aria-label="Mes anterior" (click)="go(-1)"><mat-icon>chevron_left</mat-icon></button>
        <span class="month-label">{{ label() }}</span>
        <button mat-icon-button aria-label="Mes siguiente" (click)="go(1)"><mat-icon>chevron_right</mat-icon></button>
      </div>

      <div class="totals">
        <div><span class="muted">Ingresos</span><b class="pos">{{ income() | money: 'ARS' }}</b></div>
        <div><span class="muted">Gastos</span><b class="neg">{{ expenseTotal() | money: 'ARS' }}</b></div>
        <div><span class="muted">Ahorro</span><b [class.neg]="income() - expenseTotal() < 0">{{ savingsPct() }}</b></div>
      </div>

      @if (filtered()) {
        <p class="muted small note">Los totales y el gráfico cuentan solo lo que está seleccionado abajo.</p>
      }

      @if (error()) { <p class="error">{{ error() }}</p> }

      <mat-button-toggle-group class="view" [value]="view()" (change)="view.set($event.value)">
        <mat-button-toggle value="cat">Categoría</mat-button-toggle>
        <mat-button-toggle value="grp">Tipo</mat-button-toggle>
        <mat-button-toggle value="acc">Medio de pago</mat-button-toggle>
      </mat-button-toggle-group>

      @if (bars().length) {
        <app-bar-list title="Gastos" [rows]="bars()" [action]="allLabel(view())" (actionClick)="toggleAll(view())" (toggled)="toggle(view(), $event.key)" />
      } @else if (!loading()) {
        <p class="empty">No hay gastos en {{ label() }}.</p>
      }
      @if (view() === 'cat' && incomeBars().length) {
        <app-bar-list title="Ingresos" [income]="true" [rows]="incomeBars()" [action]="allLabel('inc')" (actionClick)="toggleAll('inc')" (toggled)="toggle('inc', $event.key)" />
      }

      <div class="section-title">Últimos {{ monthsBack }} meses</div>
      <div class="chart">
        @for (m of history(); track m.month) {
          <a class="col" [routerLink]="['/reportes']" [queryParams]="{ mes: m.month }" [class.current]="m.month === month()">
            <div class="pair">
              <div class="b in" [style.height.%]="m.incomePct" [attr.title]="'Ingresos ' + (m.income | money: 'ARS')"></div>
              <div class="b out" [style.height.%]="m.expensePct" [attr.title]="'Gastos ' + (m.expense | money: 'ARS')"></div>
            </div>
            <span class="m">{{ m.short }}</span>
          </a>
        }
      </div>
      <div class="legend muted"><span class="dot in"></span> Ingresos <span class="dot out"></span> Gastos</div>
      @if (usdNote()) { <p class="muted small">Los montos en USD se convierten a {{ rate() | money: 'ARS' }}.</p> }
      }
    </div>
  `,
  styles: `
    .month { display: flex; align-items: center; justify-content: space-between; }
    .month-label { font: var(--mat-sys-title-medium); }
    .totals { display: grid; grid-template-columns: repeat(3, 1fr); gap: 8px; margin: 8px 0 16px; }
    .totals div { display: flex; flex-direction: column; }
    .view { width: 100%; margin-bottom: 12px; }
    .view mat-button-toggle { flex: 1; }
    .chart { display: grid; grid-template-columns: repeat(6, 1fr); gap: 8px; height: 140px; align-items: end; margin-top: 8px; }
    .col { display: flex; flex-direction: column; align-items: center; height: 100%; color: inherit; text-decoration: none; }
    .col.current .m { font-weight: 700; color: var(--mat-sys-primary); }
    .pair { flex: 1; width: 100%; display: flex; align-items: flex-end; justify-content: center; gap: 3px; }
    .b { width: 40%; min-height: 2px; border-radius: 3px 3px 0 0; }
    .in, .dot.in { background: #1b873f; }
    .out, .dot.out { background: var(--mat-sys-error); }
    .m { font: var(--mat-sys-label-small); margin-top: 4px; text-transform: capitalize; }
    .legend { display: flex; align-items: center; gap: 6px; margin-top: 8px; font: var(--mat-sys-body-small); }
    .dot { display: inline-block; width: 10px; height: 10px; border-radius: 2px; margin-left: 8px; }
    .small { font: var(--mat-sys-body-small); }
    .note { margin: -8px 0 12px; }
  `,
})
export class Reports {
  /** Query params: ?mes=YYYY-MM y ?vista=promedio */
  readonly mes = input<string>();
  readonly vista = input<string>();
  private readonly data = inject(DataService);
  private readonly rates = inject(RateService);
  private readonly router = inject(Router);
  protected readonly monthsBack = MONTHS_BACK;

  protected readonly averages = computed(() => this.vista() === 'promedio');
  protected readonly month = computed(() => (isMonth(this.mes()) ? this.mes()! : currentMonth()));
  protected readonly label = computed(() => monthLabel(this.month()));
  protected readonly view = signal<View>('cat');
  private readonly selections = signal<Record<ListId, Selection>>({ cat: SELECT_ALL, grp: SELECT_ALL, acc: SELECT_ALL, inc: SELECT_ALL });
  private readonly txs = signal<TransactionRow[]>([]);
  private readonly categories = signal<Category[]>([]);
  protected readonly rate = signal(1);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);
  private request = 0;

  private ars(t: TransactionRow) {
    return t.account?.currency === 'USD' ? t.amount * this.rate() : t.amount;
  }

  private readonly catById = computed(() => new Map(this.categories().map((c) => [c.id, c])));

  /** Clave del movimiento dentro de una lista (categoría, tipo o medio de pago). */
  private keyOf(t: TransactionRow, list: ListId): string {
    if (list === 'acc') return t.account_id;
    if (list === 'grp') return (t.category_id && this.catById().get(t.category_id)?.grp) || 'none';
    return t.category_id ?? 'none';
  }

  /** Movimientos que cuentan para los totales y el gráfico, según lo seleccionado en la vista actual. */
  private readonly counted = computed(() => {
    const view = this.view();
    const sel = this.selections();
    return this.txs().filter((t) => {
      if (t.type === 'expense') return isSelected(sel[view], this.keyOf(t, view));
      if (t.type === 'income') return view !== 'cat' || isSelected(sel.inc, this.keyOf(t, 'inc'));
      return false;
    });
  });
  protected readonly filtered = computed(() => this.isFiltered(this.view()) || (this.view() === 'cat' && this.isFiltered('inc')));

  private monthSum(type: 'income' | 'expense') {
    return this.counted()
      .filter((t) => t.type === type && t.date.startsWith(this.month()))
      .reduce((s, t) => s + this.ars(t), 0);
  }
  protected readonly expenseTotal = computed(() => this.monthSum('expense'));
  protected readonly income = computed(() => this.monthSum('income'));
  protected readonly savingsPct = computed(() => {
    const inc = this.income();
    if (!inc) return '—';
    return Math.round(((inc - this.expenseTotal()) / inc) * 100) + '%';
  });
  protected readonly usdNote = computed(() => this.txs().some((t) => t.account?.currency === 'USD' && t.type !== 'transfer'));

  protected readonly bars = computed(() => this.buildBars('expense', this.view(), this.expenseTotal()));
  protected readonly incomeBars = computed(() => this.buildBars('income', 'inc', this.income()));

  /** El porcentaje es sobre lo seleccionado; lo que se quitó sigue en la lista, sin barra. */
  private buildBars(type: 'income' | 'expense', list: ListId, total: number): Bar[] {
    const sel = this.selections()[list];
    const groups = new Map<string, Bar>();
    for (const t of this.txs()) {
      if (t.type !== type || !t.date.startsWith(this.month())) continue;
      const key = this.keyOf(t, list);
      let bar = groups.get(key);
      if (!bar) {
        bar = { key, value: 0, pct: 0, selected: isSelected(sel, key), ...this.describe(t, list, key) };
        groups.set(key, bar);
      }
      bar.value += this.ars(t);
    }
    return [...groups.values()]
      .map((b) => ({ ...b, value: Math.round(b.value), pct: b.selected && total ? Math.round((b.value / total) * 100) : 0 }))
      .sort((a, b) => b.value - a.value);
  }

  private describe(t: TransactionRow, list: ListId, key: string): Pick<Bar, 'label' | 'icon' | 'link'> {
    if (list === 'grp') return { label: CATEGORY_GROUPS.find((g) => g.value === key)?.label ?? 'Sin grupo' };
    if (list === 'acc') {
      return {
        label: t.account?.name ?? '—',
        icon: t.account?.type === 'credit_card' ? 'credit_card' : 'account_balance_wallet',
        link: { mes: this.month(), cuenta: key },
      };
    }
    return {
      label: t.category?.name ?? 'Sin categoría',
      icon: t.category?.icon,
      link: t.category_id ? { mes: this.month(), cat: key } : undefined,
    };
  }

  protected allLabel(list: ListId) {
    return this.isFiltered(list) ? 'Seleccionar todas' : 'Quitar todas';
  }

  protected setMode(mode: 'mes' | 'promedio') {
    this.router.navigate([], { queryParams: { vista: mode === 'promedio' ? mode : null }, queryParamsHandling: 'merge', replaceUrl: true });
  }

  private isFiltered(list: ListId) {
    return isFiltered(this.selections()[list]);
  }

  protected toggle(list: ListId, key: string) {
    this.selections.update((s) => ({ ...s, [list]: toggleSelected(s[list], key) }));
  }

  protected toggleAll(list: ListId) {
    this.selections.update((s) => ({ ...s, [list]: isFiltered(s[list]) ? SELECT_ALL : SELECT_NONE }));
  }

  protected readonly history = computed(() => {
    const months = Array.from({ length: MONTHS_BACK }, (_, i) => addMonths(this.month(), i - MONTHS_BACK + 1));
    const rows = months.map((m) => {
      let income = 0;
      let expense = 0;
      for (const t of this.counted()) {
        if (!t.date.startsWith(m)) continue;
        if (t.type === 'income') income += this.ars(t);
        else if (t.type === 'expense') expense += this.ars(t);
      }
      const [y, mo] = m.split('-').map(Number);
      const short = new Intl.DateTimeFormat('es-AR', { month: 'short' }).format(new Date(y, mo - 1, 1)).replace('.', '');
      return { month: m, short, income, expense };
    });
    const max = Math.max(1, ...rows.flatMap((r) => [r.income, r.expense]));
    return rows.map((r) => ({ ...r, incomePct: (r.income / max) * 100, expensePct: (r.expense / max) * 100 }));
  });

  constructor() {
    this.data.categories(true).then((c) => this.categories.set(c)).catch(() => undefined);
    this.rates.current().then((r) => this.rate.set(r.rate));
    effect(() => {
      const m = this.month();
      untracked(() => this.load(m));
    });
  }

  private async load(month: string) {
    const req = ++this.request;
    this.loading.set(true);
    this.error.set(null);
    try {
      const from = monthRange(addMonths(month, -(MONTHS_BACK - 1))).from;
      const to = monthRange(month).to;
      const txs = await this.data.transactions({ from, to });
      if (req === this.request) this.txs.set(txs);
    } catch (e) {
      if (req === this.request) this.error.set('Error cargando reportes: ' + (e as Error).message);
    } finally {
      if (req === this.request) this.loading.set(false);
    }
  }

  protected go(delta: number) {
    this.router.navigate([], { queryParams: { mes: addMonths(this.month(), delta) }, replaceUrl: true });
  }
}
