import { isFiltered, isSelected, SELECT_ALL, SELECT_NONE, toggleSelected } from './selection';

describe('selection', () => {
  it('arranca con todo seleccionado y tocar saca o vuelve a sumar', () => {
    expect(isSelected(SELECT_ALL, 'casa')).toBe(true);
    const sinCasa = toggleSelected(SELECT_ALL, 'casa');
    expect(isSelected(sinCasa, 'casa')).toBe(false);
    expect(isSelected(sinCasa, 'compras')).toBe(true);
    expect(isFiltered(sinCasa)).toBe(true);
    const otraVez = toggleSelected(sinCasa, 'casa');
    expect(isSelected(otraVez, 'casa')).toBe(true);
    expect(isFiltered(otraVez)).toBe(false);
  });

  it('después de "quitar todas" solo cuenta lo que se toca, aunque aparezcan ítems nuevos', () => {
    const soloCasa = toggleSelected(SELECT_NONE, 'casa');
    expect(isSelected(soloCasa, 'casa')).toBe(true);
    expect(isSelected(soloCasa, 'categoría de otro mes')).toBe(false);
    expect(isFiltered(SELECT_NONE)).toBe(true);
  });

  it('no modifica la selección original', () => {
    toggleSelected(SELECT_ALL, 'casa');
    expect(SELECT_ALL.keys.size).toBe(0);
  });
});
