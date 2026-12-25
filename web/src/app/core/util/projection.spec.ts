import { projectionFrom, projectMonth, ProjTx } from './projection';

const tx = (date: string, amount: number, over: Partial<ProjTx> = {}): ProjTx => ({ date, amount, type: 'expense', daily: true, ...over });

describe('projection', () => {
  it('lee desde tres meses antes', () => {
    expect(projectionFrom('2027-01-15')).toBe('2026-10-01');
  });

  it('sin historial sigue el ritmo del mes', () => {
    const p = projectMonth([tx('2026-11-01', 10_000, { type: 'income', daily: false }), tx('2026-11-05', 1000)], 500, 200, '2026-11-10');
    expect(p).toEqual({
      income: 10_000, expense: 1000, pendingExpense: 500, pendingIncome: 200,
      daysLeft: 20, perDay: 100, dailyLeft: 2000, result: 10_000 + 200 - 1000 - 500 - 2000,
    });
  });

  it('los fijos, puntuales y cuotas cuentan como gastados pero no marcan el ritmo', () => {
    const p = projectMonth([tx('2026-11-02', 300_000, { daily: false }), tx('2026-11-03', 1000)], 0, 0, '2026-11-10');
    expect(p.expense).toBe(301_000);
    expect(p.perDay).toBe(100);
  });

  it('mezcla el ritmo del mes con el de los anteriores según el día', () => {
    // Meses anteriores: 300 por día. Mes actual: 600 por día. A mitad de mes pesan igual.
    const txs = [tx('2026-10-10', 300 * 31), tx('2026-09-10', 300 * 30), tx('2026-11-10', 600 * 15)];
    expect(projectMonth(txs, 0, 0, '2026-11-15').perDay).toBe(450);
    expect(projectMonth(txs, 0, 0, '2026-11-30')).toMatchObject({ perDay: 300, daysLeft: 0, dailyLeft: 0 });
  });

  it('no cuenta dos veces un gasto cargado con fecha futura', () => {
    const p = projectMonth([tx('2026-11-05', 1000), tx('2026-11-20', 700)], 0, 0, '2026-11-10');
    expect(p.expense).toBe(1700);
    expect(p.dailyLeft).toBe(1300);
  });
});
