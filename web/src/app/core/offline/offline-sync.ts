import { Injectable, computed, effect, inject, signal, untracked } from '@angular/core';
import { ApiError, type AuditEvent, type Entry, GroupApi, credentialHeaders, unwrap } from '../http/api';
import { DeviceGroups, type SavedGroup, memberKeyOf } from '../group/device-groups';
import { type GroupSnapshot, OfflineStore, type SavedGroupData } from './offline-store';
import { Connectivity } from '../http/connectivity';
import { GroupSession } from '../group/session';

/** Massimo di pageSize accettato dal server (Paging.MaxPageSize). */
const PAGE_SIZE = 500;
/** Limite di sicurezza: 40 pagine da 500 = 20.000 movimenti per gruppo. */
const MAX_PAGES = 40;
/** Attività salvate per l'uso offline: le ultime 500 (una pagina). */
const AUDIT_EVENTS = 500;
/** Attività lette per capire cos'è cambiato dall'ultima volta: se sono tutte nuove si riscarica il gruppo. */
const RECENT_EVENTS = 20;
/** Più modifiche ravvicinate (es. un'importazione) fanno una sola sincronizzazione. */
const DELAY_MS = 600;

/** Unisce le pagine senza duplicati: tra una pagina e l'altra l'elenco può spostarsi. */
export function appendPage(all: Entry[], page: readonly Entry[]): Entry[] {
  const seen = new Set(all.map((e) => e.id));
  for (const e of page) if (!seen.has(e.id)) all.push(e);
  return all;
}

/** Cosa scrivere sul dispositivo: tutto il gruppo, oppure solo quello che è cambiato. */
type Update = { full: GroupSnapshot } | { group: SavedGroupData; changed: Entry[] };

/**
 * Sincronizzazione per l'uso offline: dopo ogni caricamento e ogni modifica aggiorna in IndexedDB la copia del
 * gruppo attivo (membri, saldi, rimborsi suggeriti, tutti i movimenti, ultime attività), in un colpo solo.
 * Ogni modifica sul server lascia un evento nello storico: si leggono prima gli ultimi eventi, e se quelli
 * nuovi riguardano pochi movimenti si riscaricano solo quelli. Se c'è altro (membri, importazioni, valuta...)
 * o i conti non tornano si riscarica tutto. Solo lettura: non ci sono modifiche in coda da inviare.
 */
@Injectable({ providedIn: 'root' })
export class OfflineSync {
  private readonly session = inject(GroupSession);
  private readonly devices = inject(DeviceGroups);
  private readonly api = inject(GroupApi);
  private readonly store = inject(OfflineStore);
  private readonly connectivity = inject(Connectivity);

  /** Ultima sincronizzazione del gruppo attivo (ISO), null se non ci sono dati sul dispositivo. */
  readonly syncedAt = signal<string | null>(null);

  private timer: ReturnType<typeof setTimeout> | undefined;
  private running = false;
  private again = false;
  private persistAsked = false;

  /** Quello che cambia i dati da scaricare: l'oggetto del gruppo si rinnova anche solo per il nome salvato. */
  private readonly target = computed(() => {
    const g = this.session.group();
    return g ? [g.groupId, g.token, g.memberId ?? '', g.invalid ? 1 : 0].join('|') : '';
  });

  constructor() {
    effect(() => {
      const groupId = this.session.group()?.groupId ?? null;
      untracked(() => void this.readSyncedAt(groupId));
    });
    effect(() => {
      this.target();
      this.session.version();
      const ready = this.session.loadState() === 'loaded' && !this.session.offline();
      untracked(() => (ready ? this.schedule() : clearTimeout(this.timer)));
    });
  }

  private schedule(): void {
    clearTimeout(this.timer);
    this.timer = setTimeout(() => void this.run(), DELAY_MS);
  }

  private async readSyncedAt(groupId: string | null): Promise<void> {
    this.syncedAt.set(null);
    if (!groupId) return;
    const saved = await this.store.group(groupId);
    if (saved && this.session.group()?.groupId === groupId && !this.syncedAt()) this.syncedAt.set(saved.syncedAt);
  }

  /** Scarica e salva il gruppo attivo. Gli errori non si mostrano: restano i dati della volta prima. */
  async run(): Promise<void> {
    if (this.running) {
      this.again = true;
      return;
    }
    const group = this.session.group();
    if (!group || group.invalid) return;
    this.running = true;
    try {
      const syncedAt = new Date().toISOString();
      const update = (await this.changes(group, syncedAt)) ?? { full: { groupId: group.groupId, syncedAt, ...(await this.download(group)) } };
      // Nel frattempo il gruppo può essere stato tolto dal dispositivo o il link revocato: non si riscrive.
      const still = this.devices.groups().find((g) => g.groupId === group.groupId);
      if (!still || still.invalid || still.token !== group.token) return;
      if (!(await ('full' in update ? this.store.save(update.full) : this.store.patch(update.group, update.changed)))) return;
      if (this.session.group()?.groupId === group.groupId) {
        this.syncedAt.set(syncedAt);
        this.connectivity.refreshed();
      }
      this.askPersistence();
    } catch {
      // Rete caduta a metà, limite di richieste, ecc.: si riprova alla prossima occasione.
    } finally {
      this.running = false;
      if (this.again) {
        this.again = false;
        this.schedule();
      }
    }
  }

  /**
   * Aggiornamento parziale: null se serve scaricare tutto. Gli eventi si leggono prima dei dati: una modifica
   * arrivata nel mezzo ha un evento non ancora salvato, quindi la prossima volta si rilegge comunque.
   */
  private async changes(group: SavedGroup, syncedAt: string): Promise<Update | null> {
    const saved = await this.store.group(group.groupId);
    if (!saved?.audit.length) return null;
    const headers = headersOf(group);
    const c = this.api.client;
    const recent = await unwrap(c.GET('/api/audit', { headers, params: { query: { page: 1, pageSize: RECENT_EVENTS } } }));
    const known = new Set(saved.audit.map((ev) => ev.id));
    const fresh = recent.items.filter((ev) => !known.has(ev.id));
    // Nessun evento già visto: in mezzo potrebbero essercene altri.
    if (fresh.length === recent.items.length) return null;
    const sameMember = (saved.me.member?.id ?? null) === (group.memberId ?? null);
    if (!fresh.length && sameMember) return { group: { ...saved, syncedAt }, changed: [] };
    if (fresh.some((ev) => ev.entityType !== 'entry' || !ev.entityId)) return null;

    const ids = [...new Set(fresh.map((ev) => ev.entityId ?? ''))];
    try {
      const [me, balances, settlements, count, entries, changed] = await Promise.all([
        unwrap(c.GET('/api/me', { headers })),
        unwrap(c.GET('/api/balances', { headers })).then((b) => b.balances),
        unwrap(c.GET('/api/settlements', { headers })),
        unwrap(c.GET('/api/entries', { headers, params: { query: { includeDeleted: true, page: 1, pageSize: 1 } } })).then((r) => r.totalCount),
        this.store.entries(group.groupId),
        Promise.all(ids.map((id) => unwrap(c.GET('/api/entries/{id}', { headers, params: { path: { id } } })))),
      ]);
      // I movimenti salvati più quelli nuovi devono essere quanti ne ha il server.
      if (new Set([...entries, ...changed].map((e) => e.id)).size !== count) return null;
      const audit = [...fresh, ...saved.audit].sort((a, b) => b.id - a.id).slice(0, AUDIT_EVENTS);
      return { group: { ...saved, syncedAt, me, balances, settlements, audit }, changed };
    } catch (e) {
      if (e instanceof ApiError && e.status === 404) return null;
      throw e;
    }
  }

  private async download(group: SavedGroup) {
    const headers = headersOf(group);
    const c = this.api.client;

    const audit = await unwrap(c.GET('/api/audit', { headers, params: { query: { page: 1, pageSize: AUDIT_EVENTS } } })).then((r): AuditEvent[] => r.items);
    const [me, members, balances, settlements] = await Promise.all([
      unwrap(c.GET('/api/me', { headers })),
      unwrap(c.GET('/api/members', { headers, params: { query: { includeArchived: true } } })),
      unwrap(c.GET('/api/balances', { headers })).then((b) => b.balances),
      unwrap(c.GET('/api/settlements', { headers })),
    ]);

    const entries: Entry[] = [];
    for (let page = 1; page <= MAX_PAGES; page++) {
      const result = await unwrap(c.GET('/api/entries', { headers, params: { query: { includeDeleted: true, page, pageSize: PAGE_SIZE } } }));
      appendPage(entries, result.items);
      if (!result.items.length || page * PAGE_SIZE >= result.totalCount) break;
    }
    return { me, members, balances, settlements, audit, entries };
  }

  /** Chiede al browser di non svuotare i dati quando lo spazio scarseggia (può rifiutare: non cambia nulla). */
  private askPersistence(): void {
    if (this.persistAsked) return;
    this.persistAsked = true;
    try {
      void navigator.storage?.persist?.().catch(() => undefined);
    } catch {
      // API non disponibile.
    }
  }
}

/** Token esplicito: se durante lo scaricamento si passa a un altro gruppo, le richieste restano di questo. */
function headersOf(group: SavedGroup): Record<string, string> {
  return credentialHeaders({ token: group.token, memberId: group.memberId, memberKey: memberKeyOf(group) });
}
