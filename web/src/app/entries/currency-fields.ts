import { ChangeDetectionStrategy, Component, type Signal, computed, input, signal } from '@angular/core';
import type { Schemas } from '../core/http/api';
import { parseRate, rateFromApi, rateToInput } from '../core/domain/currency';
import { CURRENCY_CODES, currencyLabel } from '../core/domain/currency-list';
import { formatDay } from '../core/domain/format';
import { inputValue } from '../core/ui/ui';
import { foreignCurrencyOf } from './entry-request';

/** Cambio di riferimento per una valuta in un giorno (GET /api/exchange-rates); null se non è disponibile. */
export type RateLookup = (currency: string, date: string) => Promise<Schemas['ExchangeRateDto'] | null>;

/**
 * Da dove viene il cambio nel campo: `saved` è quello del movimento che si modifica, `typed` l'ha scritto l'utente,
 * gli altri li ha messi il form (`reference`: cambio di riferimento del giorno `date`; `used`: ultimo usato nel
 * gruppo; `none`: nessuno dei due). Cambiando la data il form sostituisce soltanto quelli che ha messo lui; cambiando
 * valuta li sostituisce tutti.
 */
type RateOrigin = { from: 'none' | 'saved' | 'typed' | 'used' } | { from: 'reference'; date: string };

/**
 * Valuta e cambio del form del movimento. Lo crea il form (che li usa per totale, conversione e richiesta) e lo
 * passa a <app-currency-select> e <app-rate-field>, che mostrano i due campi.
 */
export class CurrencyDraft {
  /** Valuta del movimento: quella del gruppo, oppure un codice ISO diverso (movimento in valuta estera). */
  readonly text = signal('');
  readonly rateText = signal('');
  /** Valute estere già usate nel gruppo con l'ultimo cambio (GET /api/entries/currencies). */
  private readonly used = signal<Schemas['EntryCurrencyDto'][]>([]);
  private readonly origin = signal<RateOrigin>({ from: 'none' });
  /** Valuta estera e cambio del movimento che si modifica. */
  private saved: { currency: string; rateText: string } | null = null;
  /** Si sta chiedendo il cambio di riferimento. */
  readonly searching = signal(false);
  /** Cresce a ogni ricerca o quando il cambio non va più toccato: la risposta di una ricerca superata si ignora. */
  private search = 0;

  /** Codice della valuta estera, o null se il movimento è nella valuta del gruppo (o il codice non è valido). */
  readonly foreign = computed(() => foreignCurrencyOf(this.text(), this.groupCurrency()));
  /** Valuta in cui si scrivono totale e quote. */
  readonly display = computed(() => this.foreign() ?? this.groupCurrency());
  /** Le scelte più probabili: valuta del gruppo e quelle già usate (e quella del movimento, se non è in nessun elenco). */
  readonly frequent = computed(() => {
    const codes = [this.groupCurrency(), ...this.used().map((c) => c.currency)];
    if (!CURRENCY_CODES.includes(this.display())) codes.push(this.display());
    return [...new Set(codes)];
  });
  readonly others = computed(() => CURRENCY_CODES.filter((c) => !this.frequent().includes(c)));
  readonly rate = computed(() => (this.foreign() ? parseRate(this.rateText()).rate : null));
  readonly rateError = computed(() => parseRate(this.rateText()).error ?? '');
  /** Il cambio mostrato è l'ultimo usato per quella valuta: il form invita a controllarlo. */
  readonly rateFromHistory = computed(() => this.origin().from === 'used');
  /** Giorno del cambio di riferimento mostrato; vuoto se il cambio viene da altro. */
  readonly referenceDate = computed(() => {
    const origin = this.origin();
    return origin.from === 'reference' ? origin.date : '';
  });

  constructor(
    readonly groupCurrency: Signal<string>,
    private readonly date: Signal<string>,
    private readonly lookup: RateLookup,
  ) {}

  /** Elenco delle valute già usate, arrivato dal server. */
  setUsed(list: Schemas['EntryCurrencyDto'][]): void {
    this.used.set(list);
    // La valuta è stata scelta prima che arrivasse l'elenco: intanto si mostra l'ultimo cambio usato.
    if (this.origin().from === 'none') this.fillUsed();
  }

  /** Valuta e cambio di un movimento salvato (o la valuta del gruppo senza cambio). */
  reset(text: string, rateText = ''): void {
    this.keepRate();
    this.text.set(text);
    this.rateText.set(rateText);
    this.origin.set({ from: rateText ? 'saved' : 'none' });
    const currency = this.foreign();
    this.saved = currency && rateText ? { currency, rateText } : null;
  }

  /** Con un'altra valuta il cambio di prima non vale più, nemmeno se era scritto a mano. */
  setCurrency(text: string): void {
    const before = this.foreign();
    this.text.set(text);
    if (this.foreign() === before) return;
    if (this.saved && this.foreign() === this.saved.currency) {
      // Tornando alla valuta del movimento torna anche il suo cambio.
      this.keepRate();
      this.rateText.set(this.saved.rateText);
      this.origin.set({ from: 'saved' });
      return;
    }
    this.fillUsed();
    void this.fillReference();
  }

  /** La data è cambiata: si aggiorna il cambio messo dal form, non quello scritto a mano né quello salvato. */
  dateChanged(): void {
    const { from } = this.origin();
    if (from !== 'typed' && from !== 'saved') void this.fillReference();
  }

  setRate(text: string): void {
    this.keepRate();
    this.rateText.set(text);
    this.origin.set({ from: 'typed' });
  }

  /** Il cambio resta quello mostrato: una ricerca in corso non lo sostituisce più (es. si sta salvando). */
  keepRate(): void {
    this.search++;
    this.searching.set(false);
  }

  /** Ultimo cambio usato per la valuta scelta (vuoto se non è mai stata usata). */
  private fillUsed(): void {
    const code = this.foreign();
    const last = code ? rateFromApi(this.used().find((c) => c.currency === code)?.exchangeRate) : null;
    this.rateText.set(last ? rateToInput(last) : '');
    this.origin.set({ from: last ? 'used' : 'none' });
  }

  /** Cambio di riferimento per valuta e data scelte. Se non c'è, resta il cambio già nel campo. */
  private async fillReference(): Promise<void> {
    this.keepRate();
    const code = this.foreign();
    const date = this.date();
    if (!code || !date) return;
    const search = this.search;
    this.searching.set(true);
    const found = await this.lookup(code, date).catch(() => null);
    if (search !== this.search) return;
    this.searching.set(false);
    const rate = rateFromApi(found?.exchangeRate);
    if (!rate || !found?.rateDate) return;
    this.rateText.set(rateToInput(rate));
    this.origin.set({ from: 'reference', date: found.rateDate });
  }
}

/** Valuta accanto all'importo: si vede solo il codice, l'elenco ha anche i nomi. */
@Component({
  selector: 'app-currency-select',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'currency-select' },
  template: `
    <span class="input currency-select__code" aria-hidden="true">{{ currency().display() }}</span>
    <select
      class="currency-select__list"
      aria-label="Valuta"
      i18n-aria-label="@@entries.currency.label"
      [value]="currency().display()"
      (change)="currency().setCurrency(value($event))"
    >
      <optgroup label="Usate nel gruppo" i18n-label="@@entries.currency.frequent">
        @for (c of currency().frequent(); track c) {
          <option [value]="c" [selected]="c === currency().display()">{{ label(c) }}</option>
        }
      </optgroup>
      <optgroup label="Altre valute" i18n-label="@@entries.currency.others">
        @for (c of currency().others(); track c) {
          <option [value]="c" [selected]="c === currency().display()">{{ label(c) }}</option>
        }
      </optgroup>
    </select>
  `,
})
export class CurrencySelect {
  readonly currency = input.required<CurrencyDraft>();

  protected readonly value = inputValue;
  protected readonly label = currencyLabel;
}

/** Campo «Cambio» del form del movimento: compare solo con una valuta estera. */
@Component({
  selector: 'app-rate-field',
  changeDetection: ChangeDetectionStrategy.OnPush,
  host: { class: 'contents' },
  template: `
    @if (currency().foreign(); as fc) {
      <label class="field">
        <span class="field__label" i18n="@@entries.currency.rateLabel">Cambio: 1 {{ fc }} in {{ currency().groupCurrency() }}</span>
        <input
          class="input input--amount"
          inputmode="decimal"
          autocomplete="off"
          placeholder="0,0000"
          [value]="currency().rateText()"
          (input)="currency().setRate(value($event))"
          [attr.aria-invalid]="(touched() || currency().rateText() !== '') && !currency().rate()"
          aria-describedby="rate-help"
        />
        <span id="rate-help" class="field__help" [class.field__help--error]="currency().rateText() !== '' && !currency().rate()">
          @if (currency().rateText() !== '' && currency().rateError(); as err) {
            {{ err }}
          } @else if (currency().searching()) {
            <ng-container i18n="@@entries.currency.rateSearching">Cerco il cambio del giorno…</ng-container>
          } @else if (currency().referenceDate(); as day) {
            <ng-container i18n="@@entries.currency.rateReference">Cambio di riferimento del {{ formatDay(day) }}: correggilo se la carta ne ha usato un altro.</ng-container>
          } @else if (currency().rateFromHistory()) {
            <ng-container i18n="@@entries.currency.rateFromHistory">Ultimo cambio usato per {{ fc }}: controlla che valga ancora.</ng-container>
          } @else {
            <ng-container i18n="@@entries.currency.rateHelp">Quanto vale 1 {{ fc }} in {{ currency().groupCurrency() }}, es. 0,9225.</ng-container>
          }
        </span>
      </label>
    }
  `,
})
export class RateField {
  readonly currency = input.required<CurrencyDraft>();
  /** Il form ha provato a salvare: il cambio mancante si segna come non valido anche se il campo è vuoto. */
  readonly touched = input(false);

  protected readonly value = inputValue;
  protected readonly formatDay = formatDay;
}
