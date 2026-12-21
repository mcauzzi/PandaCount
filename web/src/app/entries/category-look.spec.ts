import { entryLook } from './category-look';

const tint = (category: string | null) => entryLook({ type: 'expense', category }).css.replace('entry__icon ', '');

describe('entryLook', () => {
  it('riconosce le categorie comuni, in italiano e con i codici di Tricount', () => {
    expect(tint('Cibo')).toBe(tint('FOOD_AND_DRINK'));
    expect(tint('Ristoranti')).toBe(tint('Cibo'));
    expect(tint('Spesa')).toBe(tint('GROCERIES'));
    expect(tint('Trasporti')).toBe(tint('TRANSPORT'));
    expect(tint('Alloggio')).toBe(tint('ACCOMMODATION'));
    expect(new Set(['Cibo', 'Spesa', 'Trasporti', 'Alloggio', 'Svago'].map(tint)).size).toBe(5);
  });

  it('parole che si somigliano non si confondono', () => {
    expect(tint('Caffè')).toBe(tint('Cibo'));
    expect(tint('Spese mediche')).toBe(tint('Salute'));
    expect(tint('Barca')).not.toBe(tint('Cibo'));
    expect(tint('Autografi')).not.toBe(tint('Trasporti'));
  });

  it('senza categoria o con una sconosciuta lo scontrino; rimborsi ed entrate hanno la loro icona', () => {
    expect(entryLook({ type: 'expense', category: null })).toEqual({ icon: 'receipt', css: 'entry__icon' });
    expect(entryLook({ type: 'expense', category: 'UNCATEGORIZED' }).icon).toBe('receipt');
    expect(entryLook({ type: 'transfer', category: 'Cibo' })).toEqual({ icon: 'transfer', css: 'entry__icon entry__icon--transfer' });
    expect(entryLook({ type: 'income' }).icon).toBe('income');
  });
});
