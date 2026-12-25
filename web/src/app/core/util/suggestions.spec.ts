import { buildSuggestions, exactSuggestion, matchSuggestions, PastTx } from './suggestions';

const tx = (date: string, description: string | null, category_id: string | null, account_id = 'visa', type = 'expense'): PastTx => ({
  date, description, category_id, account_id, type, amount: 100,
});

describe('suggestions', () => {
  const all = buildSuggestions([
    tx('2026-11-01', 'Nafta auto', 'compras'),
    tx('2026-12-01', 'nafta  Auto ', 'nafta', 'mp'),
    tx('2026-11-20', 'Cena', 'comida'),
    tx('2026-11-21', 'Cena', 'comida'),
    tx('2026-11-22', 'Cena', 'comida'),
    tx('2026-11-23', 'Panadería', 'comida'),
    tx('2026-11-24', 'Compra cena', 'super'),
    tx('2026-11-25', null, 'comida'),
    tx('2026-11-25', 'Nafta', 'extra', 'mp', 'income'),
  ]);

  it('junta la misma descripción y usa el dato más reciente', () => {
    const s = exactSuggestion(all, 'expense', 'NAFTA AUTO')!;
    expect(s).toMatchObject({ description: 'nafta  Auto', categoryId: 'nafta', accountId: 'mp', uses: 2 });
  });

  it('busca sin acentos, por principio de palabra y dentro del tipo', () => {
    expect(matchSuggestions(all, 'expense', 'panaderia').map((s) => s.description)).toEqual(['Panadería']);
    expect(matchSuggestions(all, 'expense', 'cen').map((s) => s.description)).toEqual(['Cena', 'Compra cena']);
    expect(matchSuggestions(all, 'income', 'nafta')).toHaveLength(1);
    expect(matchSuggestions(all, 'expense', 'zzz')).toEqual([]);
  });

  it('sin texto ofrece las más usadas', () => {
    expect(matchSuggestions(all, 'expense', '', 2).map((s) => s.description)).toEqual(['Cena', 'nafta  Auto']);
  });
});
