import { AccountBalance, Category, TransactionRow } from '../models';
import { applyPending, mergePending, PendingEntry, pendingRows } from './pending';

const acc = (id: string, balance: number) => ({ id, name: id.toUpperCase(), type: 'bank', currency: 'ARS', balance }) as AccountBalance;
const accounts = [acc('a', 1000), acc('b', 50.1)];
const categories = [{ id: 'c', name: 'Comida', icon: 'restaurant' } as Category];
const entry = (id: string, row: object): PendingEntry => ({
  id, userId: 'u', createdAt: '2026-12-10T12:00:00Z',
  rows: [{ id: 'r' + id, date: '2026-12-10', type: 'expense', account_id: 'a', amount: 100, category_id: 'c', description: 'Pan', ...row }],
});

describe('pending', () => {
  it('completa los nombres y las marca como pendientes', () => {
    const [r] = pendingRows([entry('1', {})], accounts, categories);
    expect(r).toMatchObject({ id: 'r1', account: { name: 'A' }, category: { name: 'Comida' }, to_account: null, pending: { entryId: '1' } });
  });

  it('respeta el filtro, el orden y no repite lo que ya se subió', () => {
    const base = [{ id: 'x', date: '2026-12-11', created_at: '2026-12-11' }, { id: 'r1', date: '2026-12-10', created_at: '2026-12-10' }] as TransactionRow[];
    const p = pendingRows([entry('1', {}), entry('2', { date: '2026-12-12' }), entry('3', { date: '2026-11-30' }), entry('4', { description: 'Nafta' })], accounts, categories);
    expect(mergePending(base, p, { from: '2026-12-01' }).map((r) => r.id)).toEqual(['r2', 'x', 'r4', 'r1']);
    expect(mergePending([], p, { search: 'NAF' }).map((r) => r.id)).toEqual(['r4']);
    expect(mergePending([], p, { accountId: 'b' })).toEqual([]);
  });

  it('ajusta los saldos', () => {
    const out = applyPending(accounts, [
      entry('1', {}),
      entry('2', { type: 'transfer', to_account_id: 'b', amount: 200 }),
      entry('3', { type: 'income', amount: 0.2, account_id: 'b' }),
    ]);
    expect(out.map((a) => a.balance)).toEqual([700, 250.3]);
  });
});
