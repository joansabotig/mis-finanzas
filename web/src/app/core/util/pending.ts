import { AccountBalance, Category, Transaction, TransactionFilter, TransactionInput, TransactionRow } from '../models';

/** Movimiento con el id ya elegido en el dispositivo: reintentar no lo duplica. */
export type NewTransaction = TransactionInput & { id: string };

/** Carga hecha sin internet, a la espera de subirse. Las cuotas de una compra van juntas. */
export interface PendingEntry {
  id: string;
  userId: string;
  createdAt: string;
  rows: NewTransaction[];
  /** Motivo por el que la base la rechazó (si pasó). */
  error?: string;
}

/** La fila ya estaba: un envío anterior llegó aunque se haya perdido la respuesta. */
export function alreadySaved(error: { code?: string; message: string } | null): boolean {
  return error?.code === '23505' && error.message.includes('transactions_pkey');
}

type AccountInfo = Pick<AccountBalance, 'id' | 'name' | 'currency' | 'type'>;

/** Las filas pendientes con la misma forma que las que vienen de la base. */
export function pendingRows(entries: PendingEntry[], accounts: AccountInfo[], categories: Category[]): TransactionRow[] {
  const acc = new Map(accounts.map((a) => [a.id, { name: a.name, currency: a.currency, type: a.type }]));
  const cat = new Map(categories.map((c) => [c.id, { name: c.name, icon: c.icon }]));
  return entries.flatMap((e) =>
    e.rows.map((r) => ({
      to_account_id: null,
      to_amount: null,
      recurring_id: null,
      period: null,
      ...r,
      created_at: e.createdAt,
      pending: { entryId: e.id, error: e.error },
      category: (r.category_id && cat.get(r.category_id)) || null,
      account: acc.get(r.account_id) ?? null,
      to_account: (r.to_account_id && acc.get(r.to_account_id)) || null,
    })),
  );
}

export function matchesFilter(t: Transaction, f: TransactionFilter): boolean {
  if (f.from && t.date < f.from) return false;
  if (f.to && t.date > f.to) return false;
  if (f.accountId && t.account_id !== f.accountId && t.to_account_id !== f.accountId) return false;
  if (f.categoryId && t.category_id !== f.categoryId) return false;
  const q = f.search?.trim().toLowerCase();
  return !q || !!t.description?.toLowerCase().includes(q);
}

/** Suma las pendientes a lo que devolvió la base, en el mismo orden (más nuevas primero). */
export function mergePending(rows: TransactionRow[], pending: TransactionRow[], f: TransactionFilter): TransactionRow[] {
  const ids = new Set(rows.map((r) => r.id));
  const extra = pending.filter((p) => !ids.has(p.id) && matchesFilter(p, f));
  if (!extra.length) return rows;
  const all = [...rows, ...extra].sort((a, b) => b.date.localeCompare(a.date) || b.created_at.localeCompare(a.created_at));
  return f.limit ? all.slice(0, f.limit) : all;
}

/** Saldos contando lo que todavía no se subió. */
export function applyPending(accounts: AccountBalance[], entries: PendingEntry[]): AccountBalance[] {
  const delta = new Map<string, number>();
  const add = (id: string, n: number) => delta.set(id, (delta.get(id) ?? 0) + n);
  for (const r of entries.flatMap((e) => e.rows)) {
    if (r.type === 'expense') add(r.account_id, -r.amount);
    else if (r.type === 'transfer') {
      add(r.account_id, -r.amount);
      if (r.to_account_id) add(r.to_account_id, r.to_amount ?? r.amount);
    } else add(r.account_id, r.amount);
  }
  return accounts.map((a) => (delta.has(a.id) ? { ...a, balance: Math.round((a.balance + delta.get(a.id)!) * 100) / 100 } : a));
}
