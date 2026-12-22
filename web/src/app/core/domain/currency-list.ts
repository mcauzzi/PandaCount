// Valute in circolazione (codici ISO 4217, senza metalli e unità di conto): le scelte del campo «Valuta». I nomi li dà
// il browser (Intl.DisplayNames). Non è un controllo: un movimento salvato con un altro codice resta com'è.

const CODES =
  'AED AFN ALL AMD AOA ARS AUD AWG AZN BAM BBD BDT BHD BIF BMD BND BOB BRL BSD BTN BWP BYN BZD CAD CDF CHF CLP CNY COP CRC ' +
  'CUP CVE CZK DJF DKK DOP DZD EGP ERN ETB EUR FJD FKP GBP GEL GHS GIP GMD GNF GTQ GYD HKD HNL HTG HUF IDR ILS INR IQD IRR ' +
  'ISK JMD JOD JPY KES KGS KHR KMF KPW KRW KWD KYD KZT LAK LBP LKR LRD LSL LYD MAD MDL MGA MKD MMK MNT MOP MRU MUR MVR MWK ' +
  'MXN MYR MZN NAD NGN NIO NOK NPR NZD OMR PAB PEN PGK PHP PKR PLN PYG QAR RON RSD RUB RWF SAR SBD SCR SDG SEK SGD SHP SLE ' +
  'SOS SRD SSP STN SVC SYP SZL THB TJS TMT TND TOP TRY TTD TWD TZS UAH UGX USD UYU UZS VES VND VUV WST XAF XCD XCG XOF XPF ' +
  'YER ZAR ZMW ZWG';

export const CURRENCY_CODES: readonly string[] = CODES.split(' ');

let names: Intl.DisplayNames | null = null;

/** "USD – dollaro statunitense"; solo il codice se il browser non ne conosce il nome. */
export function currencyLabel(code: string): string {
  names ??= new Intl.DisplayNames('it-IT', { type: 'currency' });
  let name: string | undefined;
  try {
    name = names.of(code);
  } catch {
    // Codice non valido (non sono tre lettere): resta il testo com'è.
  }
  return name && name !== code ? `${code} – ${name}` : code;
}
