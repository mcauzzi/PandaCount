import { ChangeDetectionStrategy, Component, DestroyRef, computed, effect, inject, input, signal, untracked } from '@angular/core';
import { Router, RouterLink } from '@angular/router';
import { ApiError, type Entry, type EntryType, GroupApi, type Member, isNetworkError, unwrap } from '../core/http/api';
import { convertTotal } from '../core/domain/currency';
import { entryTypeLabel, today } from '../core/domain/format';
import { formatCents, parseAmount, parseCents } from '../core/domain/money';
import { Connectivity } from '../core/http/connectivity';
import { withTimeout } from '../core/http/timeout';
import { GroupSession } from '../core/group/session';
import { OfflineStore } from '../core/offline/offline-store';
import { Outbox, type PendingInput } from '../core/offline/outbox';
import { savedCategories, savedCurrencies } from '../core/offline/saved-lists';
import { type EntryDraftToSave, EntrySaver, SAVE_TIMEOUT_MS, type SaveOutcome } from '../core/offline/entry-saver';
import type { PendingEntry, PendingRequest } from '../core/offline/outbox-store';
import { offlineHintText, type Toast, Toasts, inputValue, messageOf } from '../core/ui/ui';
import { UnsavedChanges } from '../core/ui/unsaved';
import { Icon } from '../shared/icon';
import { Radio } from '../shared/radio';
import { CurrencyDraft, CurrencySelect, RateField } from './currency-fields';
import { type CurrentVersion, EntryConflict } from './entry-conflict';
import { type EntryDraft, type EntryRequest, type FilledEntry, buildEntryRequest, draftFingerprint, entryRemainder, fillFromEntry, fillFromRequest } from './entry-request';
import { SplitDraft, SplitEditor } from './split-editor';

/** Attesa massima del cambio di riferimento: il server ne aspetta 5 dal servizio esterno. */
const RATE_TIMEOUT_MS = 8_000;

/** `code` del 409 quando il movimento è cambiato dopo l'apertura del form (ProblemCodes sul server). */
export const ENTRY_CONFLICT = 'entry_conflict';

@Component({
  selector: 'app-entry-form',
  changeDetection: ChangeDetectionStrategy.OnPush,
  imports: [RouterLink, Icon, CurrencySelect, RateField, SplitEditor, EntryConflict, Radio],
  templateUrl: './entry-form.html',
})
export class EntryFormPage {
  /** Id del movimento da modificare (rotta movimenti/:id/modifica). */
  readonly id = input<string>();
  /** Id di un movimento da inviare (scritto offline) da correggere prima dell'invio (rotta movimenti/da-inviare/:pendingId). */
  readonly pendingId = input<string>();
  /**
   * Rimborso da completare aperto da «Altro importo» in Saldi: chi dà e chi riceve (`?da=…&a=…`). Finito, si
   * torna ai saldi.
   */
  readonly da = input<string>();
  readonly a = input<string>();
  protected readonly backTo = computed(() => (this.da() && this.a() ? '/saldi' : '/movimenti'));
  protected readonly session = inject(GroupSession);
  private readonly api = inject(GroupApi);
  private readonly router = inject(Router);
  private readonly toasts = inject(Toasts);
  private readonly outbox = inject(Outbox);
  private readonly saver = inject(EntrySaver);
  private readonly saved = inject(OfflineStore);
  protected readonly value = inputValue;

  protected readonly types: { value: EntryType; label: string; icon: 'receipt' | 'transfer' | 'income' }[] = [
    { value: 'expense', label: entryTypeLabel('expense'), icon: 'receipt' },
    { value: 'transfer', label: entryTypeLabel('transfer'), icon: 'transfer' },
    { value: 'income', label: entryTypeLabel('income'), icon: 'income' },
  ];
  /** Dopo il nome del membro che usa il dispositivo, nelle scelte di chi paga e chi riceve. */
  protected readonly youSuffix = $localize`:Dopo il nome di chi usa il dispositivo, con lo spazio iniziale@@entries.form.youSuffix: (tu)`;
  /** Descrizione proposta per un rimborso (e tolta se si cambia tipo senza averla modificata). */
  private readonly transferDescription = $localize`:@@entries.form.transferDescription:Rimborso`;

  protected readonly type = signal<EntryType>('expense');
  protected readonly description = signal('');
  protected readonly amountText = signal('');
  protected readonly date = signal(today());
  protected readonly category = signal('');
  protected readonly paidById = signal('');
  protected readonly transferTo = signal('');
  /** Trasferimento con più destinatari (es. importato): si usa l'elenco delle quote. */
  private readonly multiTransfer = signal(false);
  private readonly original = signal<Entry | null>(null);
  /** Richiesta del movimento da inviare che si sta correggendo. */
  private readonly pendingRequest = signal<PendingRequest | null>(null);
  /** Il movimento da inviare che si sta correggendo: nomi salvati e motivo del rifiuto. */
  private readonly pendingItem = signal<Pick<PendingEntry, 'names' | 'error'> | null>(null);
  protected readonly categories = signal<string[]>([]);

  /**
   * Il salvataggio è stato rifiutato perché il movimento è cambiato nel frattempo (409 entry_conflict), con la
   * versione di adesso (null se non si è riusciti a leggerla).
   */
  protected readonly conflict = signal<{ current: CurrentVersion | null } | null>(null);

  protected readonly ready = signal(false);
  protected readonly loadError = signal('');
  protected readonly offline = inject(Connectivity).offline;
  protected readonly offlineHint = offlineHintText();
  /** Senza rete si possono scrivere movimenti nuovi (vanno in coda); le modifiche ai movimenti del server no. */
  protected readonly blockedOffline = computed(() => this.offline() && !!this.id());
  protected readonly serverError = signal('');
  protected readonly saving = signal(false);
  protected readonly touched = signal(false);

  protected readonly totalCents = computed(() => parseCents(this.amountText()));
  protected readonly amountError = computed(() => parseAmount(this.amountText()).error ?? '');
  protected readonly simpleTransfer = computed(() => this.type() === 'transfer' && !this.multiTransfer());

  /** Valuta (quella del gruppo o una estera) e cambio. */
  protected readonly currency = new CurrencyDraft(this.session.currency, this.date, async (currency, date) => {
    // Senza rete non si prova: resta l'ultimo cambio usato.
    if (this.offline()) return null;
    // Oltre l'attesa si lascia perdere senza interrompere la richiesta (withTimeout): varrebbe come rete assente e
    // metterebbe offline tutta l'app per un suggerimento.
    const giveUp = new Promise<null>((resolve) => setTimeout(() => resolve(null), RATE_TIMEOUT_MS));
    return Promise.race([unwrap(this.api.client.GET('/api/exchange-rates', { params: { query: { currency, date } } })), giveUp]);
  });
  /** Totale nella valuta del gruppo come lo calcolerà il server; null se non c'è valuta estera o manca un dato. */
  protected readonly convertedCents = computed(() => {
    const total = this.totalCents();
    const rate = this.currency.rate();
    return total === null || !rate ? null : convertTotal(total, rate);
  });
  protected readonly convertedText = computed(() => {
    const cents = this.convertedCents();
    return cents === null ? '' : formatCents(cents, this.session.currency());
  });

  /** Chi dà e chi riceve nel rimborso aperto da Saldi; null se nell'indirizzo mancano o non sono del gruppo. */
  private readonly suggested = computed(() => {
    const [from, to] = [this.da(), this.a()];
    const known = (id: string | undefined) => this.session.members().some((m) => m.id === id);
    return from && to && from !== to && known(from) && known(to) ? { from, to } : null;
  });
  /** Membri attivi più gli archiviati già presenti nel movimento che si modifica o nel rimborso aperto da Saldi. */
  protected readonly members = computed<Member[]>(() => {
    const e = this.original() ?? this.pendingRequest();
    const s = this.suggested();
    const involved = new Set(e ? [e.paidById, ...e.shares.map((x) => x.memberId)] : s ? [s.from, s.to] : []);
    return this.session.members().filter((m) => !m.isArchived || involved.has(m.id));
  });
  /**
   * Movimento da inviare: perché il server l'ha rifiutato e chi non fa più parte del gruppo (eliminato nel
   * frattempo): il form si riapre senza di loro, va controllata la divisione.
   */
  protected readonly pendingProblem = computed(() => {
    const r = this.pendingRequest();
    const item = this.pendingItem();
    if (!r || !item) return '';
    const known = new Set(this.session.members().map((m) => m.id));
    const missing = [...new Set([r.paidById, ...r.shares.map((s) => s.memberId)])].filter((id) => !known.has(id));
    if (!missing.length) return item.error ?? '';
    const names = missing.map((id) => item.names[id] ?? '—').join(', ');
    return $localize`:@@entries.form.pendingMissing:Non fanno più parte del gruppo: ${names}:names:. Il movimento è stato riaperto senza di loro: controlla chi ha pagato e la divisione prima di salvare.`;
  });
  /** «Altri dettagli» (la categoria): chiuso finché non è compilato. */
  protected readonly moreOpen = signal(false);
  protected readonly moreHint = computed(() => this.category().trim() || $localize`:@@entries.form.more.category:categoria`);
  /** Modalità di divisione, partecipanti e loro quote. */
  protected readonly split = new SplitDraft(this.members, this.totalCents);

  /** Il form come l'ha scritto l'utente: da qui la richiesta e il riepilogo. */
  private readonly draft = computed<EntryDraft>(() => ({
    type: this.type(),
    description: this.description(),
    amountText: this.amountText(),
    date: this.date(),
    category: this.category(),
    paidById: this.paidById(),
    transferTo: this.simpleTransfer() ? this.transferTo() : null,
    mode: this.split.mode(),
    members: this.members(),
    state: this.split.state(),
    currencyText: this.currency.text(),
    rateText: this.currency.rateText(),
    groupCurrency: this.session.currency(),
  }));
  protected readonly remainder = computed(() => entryRemainder(this.draft(), this.currency.display()));

  /** Quello che verrebbe salvato adesso, per il confronto in caso di conflitto; null se nel form c'è un errore. */
  protected readonly mine = computed(() => {
    const req = this.request();
    return typeof req === 'string' ? null : req;
  });

  /** Quello che c'era scritto nel form all'apertura (o dopo «Ricarica»): se è cambiato, uscendo si chiede conferma. */
  private readonly opened = signal('');
  private readonly dirty = computed(() => this.ready() && this.opened() !== '' && this.opened() !== draftFingerprint(this.draft()));
  /** Salvato: si esce senza domande. */
  private done = false;
  private closed = false;

  constructor() {
    inject(DestroyRef).onDestroy(() => (this.closed = true));
    inject(UnsavedChanges).watch({
      // Durante il salvataggio si può cambiare pagina: il movimento arriva al server o resta tra quelli da inviare.
      dirty: () => !this.done && !this.saving() && this.dirty(),
      saving: () => this.saving(),
    });
    effect(() => {
      const id = this.id();
      const pendingId = this.pendingId();
      const members = this.session.members();
      if (this.session.loadState() !== 'loaded' || !members.length || untracked(() => this.ready())) return;
      untracked(() => void this.init(id, pendingId));
    });
  }

  protected retry(): void {
    this.session.refresh().catch(() => undefined);
  }

  private async init(id: string | undefined, pendingId: string | undefined): Promise<void> {
    try {
      // Senza rete: categorie e valute dai movimenti salvati sul dispositivo.
      const groupId = () => this.session.group()?.groupId ?? '';
      const savedEntries = () => this.saved.entries(groupId());
      void unwrap(this.api.client.GET('/api/entries/categories'))
        .catch(async (e: unknown) => (isNetworkError(e) ? savedCategories(await savedEntries()) : Promise.reject(e)))
        .then((c) => this.categories.set(c))
        .catch(() => undefined);
      void unwrap(this.api.client.GET('/api/entries/currencies'))
        .catch(async (e: unknown) => (isNetworkError(e) ? savedCurrencies(await savedEntries()) : Promise.reject(e)))
        .then((c) => this.currency.setUsed(c))
        .catch(() => undefined);
      this.currency.text.set(this.session.currency());
      if (pendingId) {
        const item = await this.outbox.get(pendingId);
        if (!item || item.groupId !== groupId()) throw new Error(pendingGoneMessage());
        this.pendingRequest.set(item.request);
        this.pendingItem.set(item);
        const f = fillFromRequest(item.request, this.members(), this.session.currency());
        this.applyFilled(f);
      } else if (id) {
        const e = await unwrap(this.api.client.GET('/api/entries/{id}', { params: { path: { id } } }));
        if (e.deletedAt) throw new Error(deletedMessage());
        this.original.set(e);
        this.fill(e);
      } else {
        const self = this.session.self();
        const active = this.session.activeMembers();
        // Chi guarda soltanto sceglie chi ha pagato: un nome già messo passerebbe inosservato.
        this.paidById.set(self && !self.isArchived ? self.id : '');
        this.split.state.set(Object.fromEntries(active.map((m) => [m.id, { on: true, amount: '', weight: 1 }])));
        this.prefillTransfer();
      }
      this.opened.set(draftFingerprint(this.draft()));
      this.ready.set(true);
    } catch (e) {
      this.loadError.set(messageOf(e));
    }
  }

  /** Rimborso aperto da Saldi: manca solo l'importo. Anche chi è archiviato può avere un debito o un credito. */
  private prefillTransfer(): void {
    const s = this.suggested();
    if (!s) return;
    this.setType('transfer');
    this.paidById.set(s.from);
    this.transferTo.set(s.to);
  }

  private fill(e: Entry): void {
    this.applyFilled(fillFromEntry(e, this.members(), this.session.currency()));
  }

  private applyFilled(f: FilledEntry): void {
    this.currency.reset(f.currencyText, f.rateText);
    this.type.set(f.type);
    this.description.set(f.description);
    this.amountText.set(f.amountText);
    this.date.set(f.date);
    this.category.set(f.category);
    this.paidById.set(f.paidById);
    this.multiTransfer.set(f.multiTransfer);
    this.transferTo.set(f.transferTo);
    this.split.state.set(f.state);
    this.split.mode.set(f.mode);
    this.split.manualShares.set(f.manualShares);
    this.moreOpen.set(!!f.category);
  }

  protected setDate(date: string): void {
    this.date.set(date);
    this.currency.dateChanged();
  }

  protected setAmountText(text: string): void {
    this.amountText.set(text);
    this.split.prefillExact();
  }

  protected payerLabel(): string {
    return this.type() === 'transfer'
      ? $localize`:@@entries.form.payer.transfer:Da`
      : this.type() === 'income'
        ? $localize`:@@entries.form.payer.income:Ricevuta da`
        : $localize`:@@entries.form.payer.expense:Pagato da`;
  }

  protected sharesLabel(): string {
    return this.type() === 'income'
      ? $localize`:@@entries.form.shares.income:Spetta a`
      : this.type() === 'transfer'
        ? $localize`:@@entries.form.to:A`
        : $localize`:@@entries.form.shares.expense:Diviso tra`;
  }

  protected pageTitle(): string {
    if (this.pendingId()) return $localize`:@@entries.form.title.pending:Movimento da inviare`;
    return this.id() ? $localize`:@@entries.form.title.edit:Modifica movimento` : $localize`:@@entries.form.title.new:Nuovo movimento`;
  }

  protected descriptionPlaceholder(): string {
    return this.type() === 'transfer'
      ? $localize`:@@entries.form.description.placeholder.transfer:Rimborso`
      : this.type() === 'income'
        ? $localize`:@@entries.form.description.placeholder.income:Es. caparra restituita`
        : $localize`:@@entries.form.description.placeholder.expense:Es. cena, spesa, benzina`;
  }

  protected submitLabel(): string {
    if (this.saving()) return $localize`:@@entries.form.submit.saving:Salvataggio…`;
    return this.id() || this.pendingId() ? $localize`:@@entries.form.submit.edit:Salva modifiche` : $localize`:@@entries.form.submit.add:Aggiungi`;
  }

  /** Chi dà e chi riceve sono sempre persone diverse: scegliendo in «Da» chi era in «A», i due si scambiano. */
  protected setPayer(memberId: string): void {
    const previous = this.paidById();
    this.paidById.set(memberId);
    if (memberId === this.transferTo()) this.transferTo.set(this.simpleTransfer() ? previous : '');
  }

  protected setType(t: EntryType): void {
    this.type.set(t);
    if (t === 'transfer' && !this.description().trim()) this.description.set(this.transferDescription);
    if (t !== 'transfer' && this.description() === this.transferDescription) this.description.set('');
  }

  protected async save(e: Event): Promise<void> {
    e.preventDefault();
    await this.submit(false);
  }

  /**
   * «Sovrascrivi comunque»: ripete il salvataggio sopra la versione mostrata nel confronto. Se intanto è cambiata
   * ancora si torna a scegliere; se non si era riusciti a leggerla vince questa e basta.
   */
  protected async overwrite(): Promise<void> {
    await this.submit(true);
  }

  /** «Ricarica»: rilegge il movimento com'è adesso e lo rimette nel form al posto delle modifiche fatte qui. */
  protected async reloadEntry(): Promise<void> {
    const id = this.id();
    if (!id) return;
    this.saving.set(true);
    this.serverError.set('');
    try {
      const e = await unwrap(this.api.client.GET('/api/entries/{id}', { params: { path: { id } } }));
      this.conflict.set(null);
      if (e.deletedAt) {
        this.loadError.set(deletedMessage());
        return;
      }
      this.original.set(e);
      this.fill(e);
      this.opened.set(draftFingerprint(this.draft()));
      this.touched.set(false);
    } catch (err) {
      this.serverError.set(messageOf(err));
    } finally {
      this.saving.set(false);
    }
  }

  /** Corpo della richiesta, o il primo errore del form. */
  private request(expectedVersion: number | null = null): EntryRequest | string {
    return buildEntryRequest(this.draft(), {
      keptCategory: this.original()?.category ?? this.pendingRequest()?.category ?? null,
      expectedVersion,
    });
  }

  /** Il movimento com'è adesso e chi l'ha cambiato per ultimo; null se non si riesce a leggerlo. */
  private async readCurrent(id: string): Promise<CurrentVersion | null> {
    const params = { params: { path: { id } } };
    try {
      const [entry, history] = await withTimeout(SAVE_TIMEOUT_MS, (signal) =>
        Promise.all([
          unwrap(this.api.client.GET('/api/entries/{id}', { ...params, signal })),
          unwrap(this.api.client.GET('/api/entries/{id}/history', { ...params, signal })).catch(() => []),
        ]),
      );
      return { entry, last: history.at(-1) ?? null };
    } catch {
      return null;
    }
  }

  private async submit(overwrite: boolean): Promise<void> {
    if (this.saving()) return;
    this.touched.set(true);
    this.serverError.set('');
    const id = this.id();
    const pendingId = this.pendingId();
    // In modifica: il server rifiuta con 409 se il movimento è cambiato da quando è stato aperto (o confrontato).
    const seen = overwrite ? this.conflict()?.current?.entry : this.original();
    const req = this.request(id ? (seen?.version ?? null) : null);
    if (typeof req === 'string') {
      this.serverError.set(req);
      return;
    }
    // Si salva il cambio che si vede: se la ricerca risponde adesso non lo cambia più.
    this.currency.keepRate();
    // Gruppo, membro, valuta e nomi di adesso: durante l'attesa si può passare a un'altra pagina o a un altro gruppo.
    const draft = this.saver.prepare(req);
    this.saving.set(true);
    this.conflict.set(null);
    try {
      if (id) await this.update(id, req);
      else if (pendingId) await this.updatePending(pendingId, draft.input);
      else await this.create(draft);
    } catch (err) {
      // Il form non c'è più (si è cambiata pagina durante l'attesa): un movimento nuovo rifiutato resta tra
      // quelli da inviare, con il motivo; per una modifica resta l'avviso.
      if (this.closed) {
        if (!id && !pendingId) await this.saver.keep(draft).catch((e: unknown) => this.toasts.error(e));
        else this.toasts.error(err);
      }
      // Il form resta com'è: l'utente sceglie se ricaricare o sovrascrivere.
      else if (err instanceof ApiError && err.status === 409 && err.code === ENTRY_CONFLICT) this.conflict.set({ current: id ? await this.readCurrent(id) : null });
      else this.serverError.set(messageOf(err));
    } finally {
      this.saving.set(false);
    }
  }

  private async update(id: string, body: EntryRequest): Promise<void> {
    const saved = await withTimeout(SAVE_TIMEOUT_MS, (signal) =>
      unwrap(this.api.client.PUT('/api/entries/{id}', { params: { path: { id } }, body, signal })),
    );
    this.session.changed();
    await this.finish($localize`:@@entries.form.saved:Modifiche salvate.`, ['/movimenti', saved.id]);
  }

  /** Movimento nuovo: arriva al server, oppure resta tra quelli da inviare (EntrySaver). */
  private async create(draft: EntryDraftToSave): Promise<void> {
    const outcome = await this.saver.create(draft);
    const id = outcome.entry?.id;
    if (!id) return this.finish(queuedText(outcome.queued!), [this.backTo()]);
    // All'elenco, come senza rete: da lì si aggiunge subito il prossimo. Il dettaglio è nell'avviso.
    await this.finish($localize`:@@entries.form.added:Movimento aggiunto.`, [this.backTo()], {
      label: $localize`:@@entries.form.openAdded:Apri`,
      run: () => void this.router.navigate(['/movimenti', id]),
    });
  }

  /** Correzione di un movimento ancora da inviare: resta in coda e parte da solo appena c'è la rete. */
  private async updatePending(pendingId: string, input: PendingInput): Promise<void> {
    if (!(await this.outbox.edit(pendingId, input))) throw new Error(pendingGoneMessage());
    await this.finish(queuedText('offline'), ['/movimenti']);
  }

  private async finish(message: string, target: string[], action?: Toast['action']): Promise<void> {
    this.done = true;
    this.toasts.show(message, 'success', action);
    // Chi nel frattempo ha aperto un'altra pagina resta dov'è.
    if (!this.closed) await this.router.navigate(target, { replaceUrl: true });
  }
}

/** Avviso per un movimento nuovo rimasto sul dispositivo, secondo il motivo. */
function queuedText(reason: NonNullable<SaveOutcome['queued']>): string {
  switch (reason) {
    case 'offline':
      return $localize`:@@entries.form.queued:Salvato su questo dispositivo: verrà inviato appena c'è la rete.`;
    case 'network':
      return $localize`:@@entries.form.queuedAfterError:Connessione persa: il movimento è salvato su questo dispositivo e verrà inviato appena possibile.`;
    case 'server':
      return $localize`:@@entries.form.queuedAfterServerError:Il server non risponde correttamente: il movimento è salvato su questo dispositivo e verrà inviato appena possibile.`;
  }
}

function deletedMessage(): string {
  return $localize`:@@entries.form.deleted:Il movimento è stato eliminato: ripristinalo prima di modificarlo.`;
}

function pendingGoneMessage(): string {
  return $localize`:@@entries.form.pendingGone:Questo movimento non è più tra quelli da inviare: forse è appena arrivato al server. Lo trovi nell'elenco.`;
}
