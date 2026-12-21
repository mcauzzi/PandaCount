import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { ApiError, GroupApi } from '../http/api';
import { Connectivity } from '../http/connectivity';
import { GroupSession } from '../group/session';
import { EntrySaver, SAVE_TIMEOUT_MS } from './entry-saver';
import { Outbox } from './outbox';
import type { PendingEntry, PendingRequest } from './outbox-store';

const request = (description = 'Cena'): PendingRequest =>
  ({ date: '2026-12-01', type: 'expense', description, paidById: 'a', totalCents: 1000, category: null, splitMode: 'equal', shares: [{ memberId: 'a' }, { memberId: 'b' }] }) as PendingRequest;

type Reply = (signal: AbortSignal) => Promise<unknown>;
const status = (code: number, data?: unknown) => () => Promise.resolve({ data, error: data ? undefined : {}, response: new Response(null, { status: code }) });

function setup(...replies: Reply[]) {
  TestBed.resetTestingModule();
  const keys: string[] = [];
  const POST = (_: string, init: { params: { header: { 'Idempotency-Key': string } }; signal: AbortSignal }) => {
    keys.push(init.params.header['Idempotency-Key']);
    return (replies.shift() ?? status(201, { id: 'e1' }))(init.signal);
  };
  const group = signal({ groupId: 'g1' });
  const memberId = signal('a');
  const session = { group, memberId, currency: signal('EUR'), memberName: (id: string) => id.toUpperCase(), changed: vi.fn() };
  const outbox = { add: vi.fn<Outbox['add']>(() => Promise.resolve({} as PendingEntry)) };
  const offline = signal(false);
  TestBed.configureTestingModule({
    providers: [
      { provide: GroupApi, useValue: { client: { POST } } },
      { provide: GroupSession, useValue: session },
      { provide: Outbox, useValue: outbox },
      { provide: Connectivity, useValue: { offline } },
    ],
  });
  return { saver: TestBed.inject(EntrySaver), keys, session, group, memberId, outbox, offline };
}

describe('EntrySaver', () => {
  it('creato: avvisa le pagine; lo stesso contenuto scritto di nuovo è un altro movimento (chiave nuova)', async () => {
    const t = setup();
    expect(await t.saver.create(t.saver.prepare(request()))).toEqual({ entry: { id: 'e1' } });
    expect(t.session.changed).toHaveBeenCalledOnce();
    await t.saver.create(t.saver.prepare(request()));
    expect(new Set(t.keys).size).toBe(2);
    expect(t.outbox.add).not.toHaveBeenCalled();
  });

  it.each([408, 500, 503])('risposta %i: in coda con la chiave già usata, non un errore', async (code) => {
    const t = setup(status(code));
    expect(await t.saver.create(t.saver.prepare(request()))).toEqual({ queued: 'server' });
    expect(t.outbox.add).toHaveBeenCalledWith('g1', expect.objectContaining({ request: request() }), t.keys[0]);
  });

  it('coda non disponibile: l\'errore resta e riprovando con lo stesso contenuto la chiave è la stessa', async () => {
    const t = setup(status(500), status(500));
    t.outbox.add.mockRejectedValue(new Error('IndexedDB'));
    await expect(t.saver.create(t.saver.prepare(request()))).rejects.toThrow('IndexedDB');
    await expect(t.saver.create(t.saver.prepare(request()))).rejects.toThrow('IndexedDB');
    await t.saver.create(t.saver.prepare(request('Altra')));
    expect(t.keys[1]).toBe(t.keys[0]);
    expect(t.keys[2]).not.toBe(t.keys[0]);
  });

  it('dati rifiutati (400): l\'errore arriva a chi ha chiesto, niente in coda', async () => {
    const t = setup(status(400));
    await expect(t.saver.create(t.saver.prepare(request()))).rejects.toBeInstanceOf(ApiError);
    expect(t.outbox.add).not.toHaveBeenCalled();
  });

  it('rete che non risponde: dopo il tempo massimo la richiesta si interrompe e il movimento va in coda', async () => {
    vi.useFakeTimers();
    try {
      // Come fetch con unwrap: l'interruzione è un errore di rete (status 0).
      const t = setup((signal) => new Promise((_, reject) => signal.addEventListener('abort', () => reject(new ApiError(0, 'Connessione non riuscita.')))));
      const saving = t.saver.create(t.saver.prepare(request()));
      await vi.advanceTimersByTimeAsync(SAVE_TIMEOUT_MS - 1);
      expect(t.outbox.add).not.toHaveBeenCalled();
      await vi.advanceTimersByTimeAsync(1);
      expect(await saving).toEqual({ queued: 'network' });
      expect(t.outbox.add).toHaveBeenCalledWith('g1', expect.anything(), t.keys[0]);
    } finally {
      vi.useRealTimers();
    }
  });

  it('gruppo, membro, valuta e nomi sono quelli di quando si è salvato, anche se intanto si cambia gruppo', async () => {
    const t = setup(async () => {
      t.group.set({ groupId: 'g2' });
      t.memberId.set('z');
      throw new ApiError(0, 'Rete caduta');
    });
    await t.saver.create(t.saver.prepare(request()));
    expect(t.outbox.add).toHaveBeenCalledWith('g1', { memberId: 'a', groupCurrency: 'EUR', request: request(), names: { a: 'A', b: 'B' } }, t.keys[0]);
  });

  it('senza rete va in coda senza provare a inviarlo', async () => {
    const t = setup();
    t.offline.set(true);
    expect(await t.saver.create(t.saver.prepare(request()))).toEqual({ queued: 'offline' });
    expect(t.keys).toEqual([]);
    expect(t.outbox.add).toHaveBeenCalledWith('g1', expect.anything(), undefined);
  });
});
