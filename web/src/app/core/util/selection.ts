/**
 * Selección de ítems de una lista que cambia (las categorías varían según el mes).
 * - `only: false` → cuenta todo menos `keys` (lo inicial: todo seleccionado).
 * - `only: true`  → cuenta solamente `keys` (después de "Quitar todas").
 * Así un ítem que recién aparece al cambiar de mes respeta lo que se eligió.
 */
export interface Selection {
  only: boolean;
  keys: ReadonlySet<string>;
}

export const SELECT_ALL: Selection = { only: false, keys: new Set() };
export const SELECT_NONE: Selection = { only: true, keys: new Set() };

export function isSelected(s: Selection, key: string): boolean {
  return s.keys.has(key) === s.only;
}

export function toggleSelected(s: Selection, key: string): Selection {
  const keys = new Set(s.keys);
  if (!keys.delete(key)) keys.add(key);
  return { ...s, keys };
}

export function isFiltered(s: Selection): boolean {
  return s.only || s.keys.size > 0;
}
