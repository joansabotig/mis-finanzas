import { addMonths, monthRange } from './dates';

/** Movimiento ya pasado a pesos, con lo necesario para proyectar el mes. */
export interface ProjTx {
  date: string; // YYYY-MM-DD
  type: 'income' | 'expense';
  amount: number;
  /**
   * Gasto del día a día: ni fijo, ni puntual, ni de una categoría extraordinaria,
   * ni una cuota de una compra anterior. Es lo único que sigue "a este ritmo".
   */
  daily: boolean;
}

export interface MonthProjection {
  income: number;
  expense: number;
  /** Fijos que todavía no se pagaron / cobraron. */
  pendingExpense: number;
  pendingIncome: number;
  daysLeft: number;
  /** Gasto diario estimado para los días que faltan. */
  perDay: number;
  dailyLeft: number;
  /** Con cuánto terminaría el mes. */
  result: number;
}

const HISTORY_MONTHS = 3;

const daysIn = (month: string) => Number(monthRange(month).to.slice(8));

/** Primer día que hace falta leer para comparar con los meses anteriores. */
export function projectionFrom(today: string): string {
  return monthRange(addMonths(today.slice(0, 7), -HISTORY_MONTHS)).from;
}

/**
 * Proyecta el cierre del mes de `today`. A principio de mes hay pocos datos, así que el
 * ritmo diario se apoya en los últimos 3 meses y de a poco pasa a pesar el mes actual.
 */
export function projectMonth(txs: ProjTx[], pendingExpense: number, pendingIncome: number, today: string): MonthProjection {
  const month = today.slice(0, 7);
  const day = Number(today.slice(8));
  const total = daysIn(month);
  const sum = (rows: ProjTx[]) => rows.reduce((s, t) => s + t.amount, 0);

  const current = txs.filter((t) => t.date.startsWith(month));
  const income = sum(current.filter((t) => t.type === 'income'));
  const expense = sum(current.filter((t) => t.type === 'expense'));

  const daily = txs.filter((t) => t.type === 'expense' && t.daily);
  const currentPace = sum(daily.filter((t) => t.date.startsWith(month) && t.date <= today)) / day;
  const past = Array.from({ length: HISTORY_MONTHS }, (_, i) => addMonths(month, -1 - i))
    // Un mes sin gastos cargados no dice nada del ritmo.
    .filter((m) => txs.some((t) => t.type === 'expense' && t.date.startsWith(m)))
    .map((m) => sum(daily.filter((t) => t.date.startsWith(m))) / daysIn(m));

  const weight = past.length ? day / total : 1;
  const history = past.length ? past.reduce((s, p) => s + p, 0) / past.length : 0;
  const perDay = Math.round(weight * currentPace + (1 - weight) * history);
  const daysLeft = total - day;
  // Lo ya cargado con fecha futura de este mes está en `expense`: no se cuenta dos veces.
  const scheduled = sum(daily.filter((t) => t.date.startsWith(month) && t.date > today));
  const dailyLeft = Math.max(0, perDay * daysLeft - scheduled);

  return {
    income,
    expense,
    pendingExpense,
    pendingIncome,
    daysLeft,
    perDay,
    dailyLeft,
    result: Math.round(income + pendingIncome - expense - pendingExpense - dailyLeft),
  };
}
