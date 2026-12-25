/** Descripciones usadas antes, para completar categoría y cuenta al cargar un movimiento. */
export interface PastTx {
  date: string;
  type: string;
  description: string | null;
  category_id: string | null;
  account_id: string;
  amount: number;
}

export interface Suggestion {
  key: string;
  type: string;
  description: string;
  categoryId: string | null;
  accountId: string;
  /** Monto de la última vez (orientativo). */
  amount: number;
  uses: number;
}

/** Sin mayúsculas, acentos ni espacios de más. */
export function normalize(text: string): string {
  return text.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
}

/** Agrupa por tipo y descripción. Manda el uso más reciente, así una corrección se aprende enseguida. */
export function buildSuggestions(rows: PastTx[]): Suggestion[] {
  const map = new Map<string, Suggestion>();
  for (const r of [...rows].sort((a, b) => b.date.localeCompare(a.date))) {
    const text = normalize(r.description ?? '');
    if (!text) continue;
    const key = r.type + '|' + text;
    const found = map.get(key);
    if (found) {
      found.uses++;
      found.categoryId ??= r.category_id;
    } else {
      map.set(key, {
        key,
        type: r.type,
        description: r.description!.trim(),
        categoryId: r.category_id,
        accountId: r.account_id,
        amount: r.amount,
        uses: 1,
      });
    }
  }
  return [...map.values()];
}

/** Las que coinciden con lo escrito: primero las que empiezan igual, después las más usadas. */
export function matchSuggestions(all: Suggestion[], type: string, text: string, limit = 5): Suggestion[] {
  const q = normalize(text);
  const rank = (s: Suggestion) => {
    const d = s.key.slice(s.type.length + 1);
    return d.startsWith(q) ? 0 : d.includes(' ' + q) ? 1 : d.includes(q) ? 2 : 3;
  };
  return all
    .filter((s) => s.type === type)
    .map((s, i) => ({ s, i, r: rank(s) }))
    .filter((x) => x.r < 3)
    .sort((a, b) => a.r - b.r || b.s.uses - a.s.uses || a.i - b.i)
    .slice(0, limit)
    .map((x) => x.s);
}

export function exactSuggestion(all: Suggestion[], type: string, text: string): Suggestion | undefined {
  const key = type + '|' + normalize(text);
  return all.find((s) => s.key === key);
}
