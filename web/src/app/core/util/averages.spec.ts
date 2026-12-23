import { averageMonths, AvgTx, summarizeMonths } from './averages';

const tx = (type: AvgTx['type'], month: string, amount: number, habitual = true): AvgTx => ({ type, month, amount, habitual });

describe('averages', () => {
  it('promedia lo habitual y separa lo extraordinario', () => {
    const rows = summarizeMonths(
      [
        tx('income', '2026-10', 1000),
        tx('expense', '2026-10', 400),
        tx('expense', '2026-10', 5000, false),
        tx('income', '2026-11', 1000),
        tx('income', '2026-11', 300, false),
        tx('expense', '2026-11', 600),
        tx('expense', '2026-12', 9999), // fuera de los meses pedidos
      ],
      ['2026-10', '2026-11'],
    );
    expect(rows.every((r) => r.complete)).toBe(true);
    expect(averageMonths(rows)).toEqual({ income: 1000, expense: 500, extraIncome: 150, extraExpense: 2500 });
  });

  it('un mes sin ingresos, sin gastos o vacío no está completo', () => {
    const rows = summarizeMonths(
      [tx('expense', '2026-08', 100), tx('income', '2026-09', 100), tx('income', '2026-11', 100), tx('expense', '2026-11', 50, false)],
      ['2026-08', '2026-09', '2026-10', '2026-11'],
    );
    expect(rows.map((r) => r.complete)).toEqual([false, false, false, true]);
  });

  it('si nunca se cargan ingresos alcanza con tener gastos', () => {
    const rows = summarizeMonths([tx('expense', '2026-10', 100)], ['2026-10', '2026-11']);
    expect(rows.map((r) => r.complete)).toEqual([true, false]);
  });

  it('sin meses el promedio es cero', () => {
    expect(averageMonths([])).toEqual({ income: 0, expense: 0, extraIncome: 0, extraExpense: 0 });
  });
});
