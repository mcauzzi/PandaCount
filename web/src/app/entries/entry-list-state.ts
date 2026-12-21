import { Injectable, computed, inject, signal } from '@angular/core';
import { type Balance, type Entry, type EntryType, GroupApi, unwrap } from '../core/http/api';
import { GroupSession } from '../core/group/session';
import { OfflineFirst } from '../core/offline/offline-first';
import { OfflineStore } from '../core/offline/offline-store';
import { type EntryFilters, filterEntries } from './entry-filter';

/** Movimenti aggiunti all'elenco da ogni «Carica altri». */
export const PAGE_SIZE = 100;
/** Massimo di pageSize accettato dal server (Paging.MaxPageSize). */
const MAX_PAGE_SIZE = 500;

export interface MonthGroup {
  month: string;
  entries: Entry[];
  expensesCents: number;
}

/** Aggiunge una pagina all'elenco senza duplicati: tra due pagine possono arrivare movimenti nuovi. */
export function mergeById(current: readonly Entry[], page: readonly Entry[]): Entry[] {
  const seen = new Set(current.map((e) => e.id));
  return [...current, ...page.filter((e) => !seen.has(e.id) && seen.add(e.id))];
}

/** Spese di ogni mese, sui movimenti indicati (gli eliminati non contano). */
export function sumByMonth(entries: readonly Entry[]): Map<string, number> {
  const totals = new Map<string, number>();
  for (const e of entries) {
    if (e.type !== 'expense' || e.deletedAt) continue;
    const month = e.date.slice(0, 7);
    totals.set(month, (totals.get(month) ?? 0) + e.totalCents);
  }
  return totals;
}

/**
 * Raggruppa per mese. Il totale delle spese arriva da fuori, calcolato su tutti i movimenti filtrati e non solo
 * su quelli mostrati (dal server, /api/entries/monthly-totals, o dai movimenti salvati); senza totali si somma
 * quello che c'è.
 */
export function groupByMonth(entries: readonly Entry[], totals: ReadonlyMap<string, number> | null): MonthGroup[] {
  const sums = totals ?? sumByMonth(entries);
  const groups: MonthGroup[] = [];
  for (const e of entries) {
    const month = e.date.slice(0, 7);
    let g = groups[groups.length - 1];
    if (!g || g.month !== month) groups.push((g = { month, entries: [], expensesCents: sums.get(month) ?? 0 }));
    g.entries.push(e);
  }
  return groups;
}

/**
 * Stato dell'elenco dei movimenti: ricerca, filtri, movimenti caricati e punto in cui si era. Sta fuori dalla
 * pagina, così tornando da un movimento l'elenco è com'era; vale per un gruppo solo e si azzera quando si cambia.
 */
@Injectable({ providedIn: 'root' })
export class EntryListState {
  private readonly session = inject(GroupSession);
  private readonly api = inject(GroupApi);
  private readonly store = inject(OfflineStore);

  readonly q = signal('');
  /** La ricerca applicata (dopo una pausa nella scrittura). */
  readonly appliedQ = signal('');
  readonly memberId = signal('');
  readonly type = signal<EntryType | ''>('');
  readonly from = signal('');
  readonly to = signal('');
  readonly includeDeleted = signal(false);
  readonly filtersOpen = signal(false);

  readonly entries = signal<Entry[]>([]);
  readonly total = signal(0);
  readonly monthlyTotals = signal<ReadonlyMap<string, number> | null>(null);
  readonly balances = signal<Balance[]>([]);
  readonly loaded = signal(false);
  private readonly loader = new OfflineFirst();
  readonly loading = this.loader.loading;
  readonly error = this.loader.error;

  readonly hasMore = computed(() => this.entries().length < this.total());
  readonly activeFilters = computed(
    () => [this.memberId(), this.type(), this.from(), this.to()].filter(Boolean).length + (this.includeDeleted() ? 1 : 0),
  );
  readonly filters = computed<EntryFilters>(() => ({
    q: this.appliedQ() || undefined,
    memberId: this.memberId() || undefined,
    type: this.type() || undefined,
    from: this.from() || undefined,
    to: this.to() || undefined,
    includeDeleted: this.includeDeleted() || undefined,
  }));

  /** Punto in cui si era quando si è aperto un movimento; 0: si parte dall'alto. */
  scrollY = 0;
  private groupId: string | null = null;
  /** Filtri dei movimenti mostrati: se non sono cambiati, aggiornando restano tutte le pagine già caricate. */
  private shown: string | null = null;

  /** Il gruppo dell'elenco: se è cambiato, ricerca e filtri (che parlano dei membri dell'altro) si azzerano. */
  useGroup(groupId: string): void {
    if (this.groupId === groupId) return;
    this.groupId = groupId;
    this.loader.reset();
    this.clear();
    this.setQuery('');
    this.resetFilters();
    this.filtersOpen.set(false);
    this.scrollY = 0;
  }

  setQuery(q: string): void {
    this.q.set(q);
    this.appliedQ.set(q.trim());
  }

  resetFilters(): void {
    this.memberId.set('');
    this.type.set('');
    this.from.set('');
    this.to.set('');
    this.includeDeleted.set(false);
  }

  /** Rilegge l'elenco: da capo se gruppo, ricerca o filtri sono cambiati, altrimenti quanto se ne vedeva già. */
  refresh(): Promise<void> {
    const same = this.shown === this.filtersKey();
    return this.load(same ? Math.max(PAGE_SIZE, this.entries().length) : PAGE_SIZE, true);
  }

  /** «Carica altri». */
  more(): Promise<void> {
    return this.load(this.entries().length + PAGE_SIZE, false);
  }

  private filtersKey(): string {
    return JSON.stringify([this.groupId, this.filters()]);
  }

  /** Mostra i primi `wanted` movimenti (di più se una pagina è più grande). `reset`: tutti riletti, con saldi e totali. */
  private load(wanted: number, reset: boolean): Promise<void> {
    const groupId = this.groupId ?? '';
    const key = this.filtersKey();
    const filters = this.filters();
    // Con pagine intere già caricate basta la pagina successiva; altrimenti si rilegge tutto (`have` = 0).
    const have = !reset && this.entries().length % PAGE_SIZE === 0 ? this.entries().length : 0;
    // Prima i dati salvati sul dispositivo (all'apertura e al cambio di gruppo), poi la rete li aggiorna.
    // Senza rete: movimenti dell'ultima sincronizzazione, con ricerca e filtri applicati sul dispositivo.
    return this.loader.load({
      key: groupId,
      preview: reset,
      remote: () =>
        Promise.all([
          this.fetch(filters, have, wanted),
          reset && this.session.memberId() ? unwrap(this.api.client.GET('/api/balances')).then((b) => b.balances) : Promise.resolve(null),
          // Totali del mese su tutti i movimenti filtrati (l'elenco è paginato). Se falliscono si somma la pagina.
          reset
            ? unwrap(this.api.client.GET('/api/entries/monthly-totals', { params: { query: filters } })).then(
                (t) => new Map(t.map((m) => [m.month, m.expensesCents])),
                () => null,
              )
            : Promise.resolve(undefined),
        ]),
      saved: async () => {
        const [saved, entries] = await Promise.all([this.store.group(groupId), this.store.entries(groupId)]);
        return saved ? { saved, entries } : null;
      },
      showRemote: ([result, balances, totals]) => {
        this.entries.set(!have ? result.items : mergeById(this.entries(), result.items));
        if (totals !== undefined) this.monthlyTotals.set(totals);
        this.total.set(result.totalCount);
        if (balances) this.balances.set(balances);
        this.shown = key;
        this.loaded.set(true);
      },
      showSaved: ({ saved, entries }) => {
        const list = filterEntries(entries, filters);
        // Anche i dati salvati si mostrano a pagine: disegnare migliaia di righe blocca il telefono.
        this.entries.set(list.slice(0, wanted));
        this.total.set(list.length);
        this.monthlyTotals.set(sumByMonth(list));
        this.balances.set(saved.balances);
        this.shown = key;
        this.loaded.set(true);
      },
      clear: () => this.clear(),
    });
  }

  private clear(): void {
    this.entries.set([]);
    this.total.set(0);
    this.monthlyTotals.set(null);
    this.balances.set([]);
    this.shown = null;
    this.loaded.set(false);
  }

  /** Movimenti da `have` a `wanted` (multiplo di una pagina), con il minor numero di richieste. */
  private async fetch(filters: EntryFilters, have: number, wanted: number): Promise<{ items: Entry[]; totalCount: number }> {
    const get = (page: number, pageSize: number) => unwrap(this.api.client.GET('/api/entries', { params: { query: { ...filters, page, pageSize } } }));
    if (have) return get(have / PAGE_SIZE + 1, PAGE_SIZE);
    const count = Math.ceil(wanted / PAGE_SIZE) * PAGE_SIZE;
    if (count <= MAX_PAGE_SIZE) return get(1, count);
    const pages = await Promise.all(Array.from({ length: Math.ceil(count / MAX_PAGE_SIZE) }, (_, i) => get(i + 1, MAX_PAGE_SIZE)));
    return { items: pages.reduce<Entry[]>((all, p) => mergeById(all, p.items), []), totalCount: pages[0].totalCount };
  }
}
