import { describe, expect, it } from 'vitest';
import { normalizeCurrency } from './currency';
import { CURRENCY_CODES, currencyLabel } from './currency-list';

describe('elenco delle valute', () => {
  it('codici validi, in ordine e senza doppioni', () => {
    expect(CURRENCY_CODES.every((c) => normalizeCurrency(c) === c)).toBe(true);
    expect([...new Set(CURRENCY_CODES)].sort()).toEqual(CURRENCY_CODES);
  });

  it('etichetta con il nome in italiano, o solo il codice se non ha un nome', () => {
    expect(currencyLabel('CHF')).toBe('CHF – franco svizzero');
    expect(currencyLabel('XYZ')).toBe('XYZ');
    expect(currencyLabel('??')).toBe('??');
  });
});
