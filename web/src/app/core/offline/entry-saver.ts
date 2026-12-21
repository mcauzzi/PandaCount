import { Injectable, inject } from '@angular/core';
import { ApiError, type Entry, GroupApi, unwrap } from '../http/api';
import { Connectivity } from '../http/connectivity';
import { withTimeout } from '../http/timeout';
import { GroupSession } from '../group/session';
import { Outbox, type PendingInput } from './outbox';
import type { PendingRequest } from './outbox-store';
import { newPendingId } from './pending-entry';

/** Oltre questa attesa il salvataggio si considera senza risposta: il movimento va in coda. */
export const SAVE_TIMEOUT_MS = 15_000;

/** Un movimento da salvare con tutto quello che serve, fissato quando si preme il pulsante. */
export interface EntryDraftToSave {
  groupId: string;
  input: PendingInput;
}

/**
 * Esito di un salvataggio: il movimento creato, oppure il motivo per cui è finito tra quelli da inviare
 * (`offline`: la rete mancava già; `network`: nessuna risposta; `server`: 408 o 5xx).
 */
export type SaveOutcome = { entry: Entry; queued?: undefined } | { entry?: undefined; queued: 'offline' | 'network' | 'server' };

/** Errore che non dice se il movimento è stato creato: rete caduta, tempo scaduto, 408 o errore del server. */
export function isUncertain(e: unknown): e is ApiError {
  return e instanceof ApiError && (e.status === 0 || e.status === 408 || e.status >= 500);
}

/**
 * Crea i movimenti nuovi (dal form e da «Segna come pagato») senza perderli e senza doppioni. Se la risposta
 * non arriva, il movimento passa nella coda dei movimenti da inviare con la stessa Idempotency-Key. Se nemmeno
 * la coda è disponibile (IndexedDB) l'errore resta al chiamante, e la chiave resta la stessa: riprovando con lo
 * stesso contenuto il server riconosce il movimento che forse ha già.
 */
@Injectable({ providedIn: 'root' })
export class EntrySaver {
  private readonly api = inject(GroupApi);
  private readonly session = inject(GroupSession);
  private readonly outbox = inject(Outbox);
  private readonly connectivity = inject(Connectivity);
  /** Chiavi dei contenuti il cui invio non ha ancora un esito certo. */
  private readonly keys = new Map<string, string>();

  /** Fissa gruppo, membro, valuta e nomi di adesso: durante l'attesa si può cambiare pagina, nome o gruppo. */
  prepare(request: PendingRequest): EntryDraftToSave {
    const names: Record<string, string> = {};
    for (const id of [request.paidById, ...request.shares.map((s) => s.memberId)]) names[id] = this.session.memberName(id);
    return {
      groupId: this.session.group()?.groupId ?? '',
      input: { memberId: this.session.memberId(), groupCurrency: this.session.currency(), request, names },
    };
  }

  async create(draft: EntryDraftToSave): Promise<SaveOutcome> {
    const content = JSON.stringify([draft.groupId, draft.input.request]);
    if (this.connectivity.offline()) {
      await this.enqueue(draft, content);
      return { queued: 'offline' };
    }
    const key = this.keys.get(content) ?? newPendingId();
    this.keys.set(content, key);
    let entry: Entry;
    try {
      entry = await withTimeout(SAVE_TIMEOUT_MS, (signal) =>
        unwrap(this.api.client.POST('/api/entries', { params: { header: { 'Idempotency-Key': key } }, body: draft.input.request, signal })),
      );
    } catch (e) {
      if (!isUncertain(e)) throw e;
      await this.enqueue(draft, content);
      return { queued: e.status === 0 ? 'network' : 'server' };
    }
    this.keys.delete(content);
    if (this.session.group()?.groupId === draft.groupId) this.session.changed();
    return { entry };
  }

  /**
   * Rifiutato dal server quando il form non c'è più: si tiene tra quelli da inviare, dove si vedono il motivo e
   * i pulsanti per correggerlo o scartarlo.
   */
  keep(draft: EntryDraftToSave): Promise<void> {
    return this.enqueue(draft, JSON.stringify([draft.groupId, draft.input.request]));
  }

  private async enqueue(draft: EntryDraftToSave, content: string): Promise<void> {
    if (!draft.groupId) throw new Error($localize`:@@core.offline.saver.noGroup:Nessun gruppo aperto.`);
    await this.outbox.add(draft.groupId, draft.input, this.keys.get(content));
    this.keys.delete(content);
  }
}
