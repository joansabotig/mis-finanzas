/** Promedio mensual de lo habitual, para planificar cuánto se puede ahorrar o invertir. */
export interface AvgTx {
  type: 'income' | 'expense';
  month: string; // YYYY-MM
  /** Monto en pesos. */
  amount: number;
  habitual: boolean;
}

export interface MonthSummary {
  month: string;
  /** Solo lo habitual. */
  income: number;
  expense: number;
  extraIncome: number;
  extraExpense: number;
  hasIncome: boolean;
  hasExpense: boolean;
  /** Tiene los datos necesarios para entrar en el promedio. */
  complete: boolean;
}

/**
 * Un mes está completo si tiene ingresos y gastos cargados: si faltan unos u otros, el
 * promedio de lo que queda sale mal. Si nunca se cargan ingresos, alcanza con los gastos.
 */
export function summarizeMonths(txs: AvgTx[], months: string[]): MonthSummary[] {
  const rows = months.map((month) => {
    const row = { month, income: 0, expense: 0, extraIncome: 0, extraExpense: 0, hasIncome: false, hasExpense: false };
    for (const t of txs) {
      if (t.month !== month) continue;
      if (t.type === 'income') {
        row.hasIncome = true;
        if (t.habitual) row.income += t.amount;
        else row.extraIncome += t.amount;
      } else {
        row.hasExpense = true;
        if (t.habitual) row.expense += t.amount;
        else row.extraExpense += t.amount;
      }
    }
    return row;
  });
  const anyIncome = rows.some((r) => r.hasIncome);
  return rows.map((r) => ({ ...r, complete: r.hasExpense && (r.hasIncome || !anyIncome) }));
}

export interface Averages {
  income: number;
  expense: number;
  extraIncome: number;
  extraExpense: number;
}

export function averageMonths(rows: MonthSummary[]): Averages {
  const avg = (pick: (r: MonthSummary) => number) => (rows.length ? rows.reduce((s, r) => s + pick(r), 0) / rows.length : 0);
  return {
    income: avg((r) => r.income),
    expense: avg((r) => r.expense),
    extraIncome: avg((r) => r.extraIncome),
    extraExpense: avg((r) => r.extraExpense),
  };
}
