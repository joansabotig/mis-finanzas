import { Component, computed, inject, OnInit, signal } from '@angular/core';
import { MatIconModule } from '@angular/material/icon';
import { MatProgressBarModule } from '@angular/material/progress-bar';
import { MatSnackBar } from '@angular/material/snack-bar';
import { DataService } from '../../core/data.service';
import { Category, isHabitual, TransactionRow } from '../../core/models';
import { RateService } from '../../core/rate.service';
import { averageMonths, AvgTx, MonthSummary, summarizeMonths } from '../../core/util/averages';
import { addMonths, currentMonth, monthLabel, monthRange } from '../../core/util/dates';
import { Bar, BarList } from '../../shared/bar-list';
import { MoneyPipe } from '../../shared/money.pipe';

const MONTHS = 6;

/** Promedio mensual de lo habitual en los últimos meses terminados (Reportes → Promedio). */
@Component({
  selector: 'app-averages',
  imports: [BarList, MoneyPipe, MatIconModule, MatProgressBarModule],
  template: `
    @if (loading()) { <mat-progress-bar mode="indeterminate" /> }
    @if (error()) { <p class="error">{{ error() }}</p> }
    @if (!loading() && !error()) {
      @if (used().length) {
        <div class="result">
          @if (avg().income) {
            <span class="muted">{{ left() >= 0 ? 'Podés ahorrar o invertir por mes' : 'Por mes gastás de más' }}</span>
            <b class="big" [class.neg]="left() < 0">{{ abs(left()) | money: 'ARS' }}</b>
            @if (left() >= 0) { <span class="muted small">{{ leftPct() }}% de tus ingresos habituales</span> }
          } @else {
            <span class="muted">Gastás habitualmente por mes</span>
            <b class="big">{{ avg().expense | money: 'ARS' }}</b>
          }
        </div>

        @if (avg().income) {
          <div class="totals">
            <div><span class="muted">Ingresos habituales</span><b class="pos">{{ avg().income | money: 'ARS' }}</b></div>
            <div><span class="muted">Gastos habituales</span><b class="neg">{{ avg().expense | money: 'ARS' }}</b></div>
          </div>
        }
        <p class="muted small">
          Promedio de {{ used().length === 1 ? '1 mes terminado' : used().length + ' meses terminados' }}, sin contar lo extraordinario.
          @if (avg().income && (avg().extraExpense || avg().extraIncome)) {
            Contándolo, {{ realLeft() >= 0 ? 'te quedaron' : 'gastaste de más' }} {{ abs(realLeft()) | money: 'ARS' }} por mes.
          }
        </p>
      } @else {
        <p class="empty">Todavía no hay meses terminados con ingresos y gastos cargados para sacar un promedio.</p>
      }

      @if (expenseBars().length || incomeBars().length) {
        <p class="muted small hint">Tocá una categoría para marcarla como habitual (con tilde) o extraordinaria. Queda guardado.</p>
      }
      @if (expenseBars().length) {
        <app-bar-list title="Gastos por mes" [rows]="expenseBars()" (toggled)="toggleCategory($event)" />
      }
      @if (incomeBars().length) {
        <app-bar-list title="Ingresos por mes" [income]="true" [rows]="incomeBars()" (toggled)="toggleCategory($event)" />
      }

      <div class="section-title">Meses del promedio</div>
      <p class="muted small hint">Montos habituales. Tocá un mes para sacarlo si no lo tenés completo.</p>
      <div class="months">
        @for (m of months(); track m.month) {
          <button type="button" class="month" [class.off]="!isUsed(m)" [attr.aria-pressed]="isUsed(m)" [disabled]="!m.hasIncome && !m.hasExpense" (click)="toggleMonth(m.month)">
            <mat-icon class="check">{{ isUsed(m) ? 'check_circle' : 'radio_button_unchecked' }}</mat-icon>
            <span class="name">
              {{ label(m.month) }}
              @if (missing(m); as text) { <span class="muted small">{{ text }}</span> }
            </span>
            <span class="nums">
              <span class="pos">{{ m.income | money: 'ARS' }}</span>
              <span class="neg">{{ m.expense | money: 'ARS' }}</span>
            </span>
          </button>
        }
      </div>
      @if (usd()) { <p class="muted small">Los montos en USD se convierten a {{ rate() | money: 'ARS' }}.</p> }
    }
  `,
  styles: `
    .result { display: flex; flex-direction: column; align-items: center; gap: 2px; margin: 12px 0 16px; text-align: center; }
    .big { font: var(--mat-sys-headline-medium); font-weight: 700; }
    .totals { display: grid; grid-template-columns: 1fr 1fr; gap: 8px; }
    .totals div { display: flex; flex-direction: column; }
    .small { font: var(--mat-sys-body-small); }
    .hint { margin: 8px 0 0; }
    .months { display: flex; flex-direction: column; margin-top: 8px; }
    .month { display: flex; align-items: center; gap: 8px; padding: 8px 0; border: 0; border-bottom: 1px solid var(--mat-sys-outline-variant); background: none; color: inherit; font: inherit; text-align: left; cursor: pointer; }
    .month:disabled { cursor: default; }
    .month .check { font-size: 20px; width: 20px; height: 20px; color: var(--mat-sys-primary); }
    .month.off .check, .month.off .name, .month.off .nums span { color: var(--mat-sys-outline); }
    .name { flex: 1; min-width: 0; display: flex; flex-direction: column; }
    .nums { display: flex; flex-direction: column; align-items: flex-end; font-variant-numeric: tabular-nums; }
  `,
})
export class AveragesReport implements OnInit {
  private readonly data = inject(DataService);
  private readonly rates = inject(RateService);
  private readonly snack = inject(MatSnackBar);
  protected readonly label = monthLabel;
  protected readonly abs = Math.abs;

  private readonly txs = signal<TransactionRow[]>([]);
  private readonly categories = signal<Category[]>([]);
  /** Meses a los que se les invirtió a mano el criterio automático. */
  private readonly toggledMonths = signal<ReadonlySet<string>>(new Set());
  protected readonly rate = signal(1);
  protected readonly loading = signal(true);
  protected readonly error = signal<string | null>(null);

  /** El mes en curso queda afuera: todavía le faltan gastos. */
  private readonly range = Array.from({ length: MONTHS }, (_, i) => addMonths(currentMonth(), i - MONTHS));

  private readonly catById = computed(() => new Map(this.categories().map((c) => [c.id, c])));

  /** Sin categoría solo se considera habitual si es un gasto fijo. */
  private habitual(t: TransactionRow): boolean {
    return t.category_id ? isHabitual(this.catById().get(t.category_id)) : !!t.recurring_id;
  }

  private ars(t: TransactionRow) {
    return t.account?.currency === 'USD' ? t.amount * this.rate() : t.amount;
  }

  protected readonly months = computed(() => {
    const txs = this.txs().map<AvgTx>((t) => ({
      type: t.type as AvgTx['type'],
      month: t.date.slice(0, 7),
      amount: this.ars(t),
      habitual: this.habitual(t),
    }));
    return summarizeMonths(txs, this.range);
  });
  protected readonly used = computed(() => this.months().filter((m) => this.isUsed(m)));
  protected readonly avg = computed(() => {
    // Sin centavos: es una estimación.
    const a = averageMonths(this.used());
    return {
      income: Math.round(a.income),
      expense: Math.round(a.expense),
      extraIncome: Math.round(a.extraIncome),
      extraExpense: Math.round(a.extraExpense),
    };
  });
  protected readonly left = computed(() => this.avg().income - this.avg().expense);
  protected readonly leftPct = computed(() => Math.round((this.left() / this.avg().income) * 100));
  protected readonly realLeft = computed(() => this.left() + this.avg().extraIncome - this.avg().extraExpense);
  protected readonly usd = computed(() => this.txs().some((t) => t.account?.currency === 'USD'));

  protected readonly expenseBars = computed(() => this.bars('expense', this.avg().expense));
  protected readonly incomeBars = computed(() => this.bars('income', this.avg().income));

  private bars(type: 'income' | 'expense', total: number): Bar[] {
    const used = new Set(this.used().map((m) => m.month));
    const groups = new Map<string, Bar>();
    for (const t of this.txs()) {
      if (t.type !== type || !used.has(t.date.slice(0, 7))) continue;
      const selected = this.habitual(t);
      const key = t.category_id ?? (selected ? 'fijos' : 'none');
      let bar = groups.get(key);
      if (!bar) {
        bar = {
          key,
          label: t.category?.name ?? (selected ? 'Fijos sin categoría' : 'Sin categoría'),
          icon: t.category?.icon,
          value: 0,
          pct: 0,
          selected,
          fixed: !t.category_id,
          link: t.category_id ? { cat: t.category_id, todo: '1' } : undefined,
        };
        groups.set(key, bar);
      }
      bar.value += this.ars(t) / used.size;
    }
    return [...groups.values()]
      .map((b) => ({ ...b, value: Math.round(b.value), pct: b.selected && total ? Math.round((b.value / total) * 100) : 0 }))
      .sort((a, b) => b.value - a.value);
  }

  async ngOnInit() {
    try {
      const [txs, categories, rate] = await Promise.all([
        this.data.transactions({ from: monthRange(this.range[0]).from, to: monthRange(this.range[MONTHS - 1]).to }),
        this.data.categories(true),
        this.rates.current(),
      ]);
      this.txs.set(txs.filter((t) => t.type === 'income' || t.type === 'expense'));
      this.categories.set(categories);
      this.rate.set(rate.rate);
    } catch (e) {
      this.error.set('Error cargando el promedio: ' + (e as Error).message);
    } finally {
      this.loading.set(false);
    }
  }

  protected isUsed(m: MonthSummary) {
    return m.complete !== this.toggledMonths().has(m.month);
  }

  protected missing(m: MonthSummary): string | null {
    if (m.complete) return null;
    if (!m.hasIncome && !m.hasExpense) return 'Sin movimientos';
    return m.hasExpense ? 'Sin ingresos cargados' : 'Sin gastos cargados';
  }

  protected toggleMonth(month: string) {
    this.toggledMonths.update((s) => {
      const next = new Set(s);
      if (!next.delete(month)) next.add(month);
      return next;
    });
  }

  /** Se ve al instante; si no se pudo guardar, vuelve a como estaba. */
  protected async toggleCategory(bar: Bar) {
    const habitual = !bar.selected;
    this.setHabitual(bar.key, habitual);
    try {
      await this.data.setCategoryHabitual(bar.key, habitual);
      this.snack.open(`${bar.label}: ${habitual ? 'habitual' : 'extraordinaria'}`, undefined, { duration: 2000 });
    } catch (e) {
      this.setHabitual(bar.key, !habitual);
      const msg = (e as Error).message;
      this.snack.open(
        msg.includes('is_habitual') ? 'Falta aplicar la migración 6 en Supabase (ver SETUP.md).' : 'No se pudo guardar: ' + msg,
        'OK',
        { duration: 6000 },
      );
    }
  }

  private setHabitual(id: string, value: boolean) {
    this.categories.update((cs) => cs.map((c) => (c.id === id ? { ...c, is_habitual: value } : c)));
  }
}
