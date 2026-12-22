import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IDBFactory } from 'fake-indexeddb';
import { ApiError, GroupApi, type Member } from '../core/http/api';
import { Connectivity } from '../core/http/connectivity';
import { GroupSession } from '../core/group/session';
import { type GroupSnapshot, OFFLINE_IDB, OfflineStore } from '../core/offline/offline-store';
import { OutboxStore } from '../core/offline/outbox-store';
import { Confirm, Toasts } from '../core/ui/ui';
import { BalancesPage } from './balances';

const IBAN = 'IT60X0542811101000000123456';

const members = [
  { id: 'a', name: 'Anna', isArchived: false, createdAt: '2026-12-01T10:00:00Z', isProtected: false, payment: null },
  { id: 'b', name: 'Bruno', isArchived: false, createdAt: '2026-12-01T10:00:00Z', isProtected: false, payment: { iban: IBAN, paypalMe: 'bruno82', note: 'Satispay: 333 1234567' } },
  { id: 'c', name: 'Carla', isArchived: false, createdAt: '2026-12-01T10:00:00Z', isProtected: false },
] as Member[];

const balances = [
  { memberId: 'a', memberName: 'Anna', isArchived: false, paidCents: 0, owedCents: 1730, balanceCents: -1730 },
  { memberId: 'b', memberName: 'Bruno', isArchived: false, paidCents: 1230, owedCents: 0, balanceCents: 1230 },
  { memberId: 'c', memberName: 'Carla', isArchived: false, paidCents: 500, owedCents: 0, balanceCents: 500 },
];

const settlements = [
  { fromMemberId: 'a', fromName: 'Anna', toMemberId: 'b', toName: 'Bruno', amountCents: 1230 },
  { fromMemberId: 'a', fromName: 'Anna', toMemberId: 'c', toName: 'Carla', amountCents: 500 },
];

const snapshot = (): GroupSnapshot =>
  ({
    groupId: 'g1',
    syncedAt: '2026-12-06T12:00:00.000Z',
    me: { group: { id: 'g1', name: 'Vacanze', currency: 'EUR', isArchived: false }, member: null },
    members,
    balances,
    settlements,
    audit: [],
    entries: [],
  }) as unknown as GroupSnapshot;

interface PostInit {
  params: { header: { 'Idempotency-Key': string } };
  body: { type: string };
}

async function setup(online: boolean, memberId = 'a', post: (init: PostInit) => Promise<unknown> = () => Promise.reject(new Error('non atteso'))) {
  TestBed.resetTestingModule();
  const offline = signal(!online);
  const savedMembers = signal<Member[]>([]);
  const deleted: unknown[] = [];
  const api = {
    client: {
      GET: (path: string) =>
        online
          ? Promise.resolve({ data: path === '/api/balances' ? { currency: 'EUR', balances } : settlements, response: new Response(null, { status: 200 }) })
          : Promise.reject(new ApiError(0, 'Rete assente')),
      POST: (_path: string, init: PostInit) => post(init),
      DELETE: (_path: string, init: unknown) => {
        deleted.push(init);
        return Promise.resolve({ response: new Response(null, { status: 204 }) });
      },
    },
  };
  const session = {
    group: signal({ groupId: 'g1' }),
    version: signal(0),
    memberId: signal<string | null>(memberId),
    members: savedMembers,
    currency: computed(() => 'EUR'),
    readOnly: computed(() => false),
    memberName: (id: string) => members.find((m) => m.id === id)?.name ?? '—',
    changed: vi.fn(),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: OFFLINE_IDB, useValue: new IDBFactory() },
      { provide: GroupApi, useValue: api },
      { provide: GroupSession, useValue: session },
      { provide: Connectivity, useValue: { offline, retry: signal(0) } },
    ],
  });
  // Dati dell'ultima sincronizzazione nel vero OfflineStore (IndexedDB finto): i membri con i dati di pagamento.
  const store = TestBed.inject(OfflineStore);
  expect(await store.save(snapshot())).toBe(true);
  savedMembers.set((await store.group('g1'))!.members);

  const fixture = TestBed.createComponent(BalancesPage);
  fixture.detectChanges();
  for (let i = 0; i < 5; i++) {
    await new Promise((r) => setTimeout(r, 5));
    await fixture.whenStable();
    fixture.detectChanges();
  }
  const el = fixture.nativeElement as HTMLElement;
  const settle = async () => {
    for (let i = 0; i < 5; i++) {
      await new Promise((r) => setTimeout(r, 5));
      fixture.detectChanges();
    }
  };
  /** «Segna come pagato» sul rimborso `i`, con la conferma. */
  const markPaid = async (i: number) => {
    Array.from(el.querySelectorAll('.settlement')[i].querySelectorAll('button')).find((b) => b.textContent.includes('Segna come pagato'))!.click();
    TestBed.inject(Confirm).close(true);
    await settle();
  };
  return { el, markPaid, settle, deleted };
}

describe('BalancesPage: come pagare nei rimborsi suggeriti', () => {
  it('sotto il rimborso verso chi ha i dati di pagamento: IBAN, PayPal con importo e nota', async () => {
    const { el } = await setup(true);
    const items = el.querySelectorAll('.settlement');
    expect(items.length).toBe(2);
    const toBruno = items[0];
    expect(toBruno.querySelector('[data-testid="payment-iban"]')?.textContent).toBe('IT60 X054 2811 1010 0000 0123 456');
    expect(toBruno.querySelector('[data-testid="payment-paypal"]')?.getAttribute('href')).toBe('https://paypal.me/bruno82/12.30EUR');
    expect(toBruno.querySelector('[data-testid="payment-note"]')?.textContent).toBe('Satispay: 333 1234567');
    // Carla non ha dati di pagamento: niente riquadro.
    expect(items[1].querySelector('app-payment-options')).toBeNull();
  });

  it('offline, dai dati salvati sul dispositivo: «Copia IBAN» e il link restano, «Segna come pagato» no', async () => {
    const { el } = await setup(false);
    const toBruno = el.querySelectorAll('.settlement')[0];
    expect(toBruno.querySelector('[data-testid="payment-iban"]')?.textContent).toBe('IT60 X054 2811 1010 0000 0123 456');
    const buttons = [...toBruno.querySelectorAll<HTMLButtonElement>('button')];
    expect(buttons.find((b) => b.textContent?.includes('Segna come pagato'))?.disabled).toBe(true);
    expect(buttons.find((b) => b.getAttribute('aria-label') === 'Copia IBAN di Bruno')?.disabled).toBe(false);
    expect(toBruno.querySelector('[data-testid="payment-paypal"]')).not.toBeNull();
  });
});

describe('BalancesPage: «Segna come pagato»', () => {
  const primary = (el: HTMLElement) =>
    Array.from(el.querySelectorAll('.settlement')).map((s) => Array.from(s.querySelectorAll('button')).some((b) => b.classList.contains('btn--primary')));

  it('in evidenza solo i rimborsi che riguardano chi usa l\'app', async () => {
    expect(primary((await setup(true, 'b')).el)).toEqual([true, false]);
    expect(primary((await setup(true, 'a')).el)).toEqual([true, true]);
  });

  it('manda una Idempotency-Key e, se il server non risponde bene, il rimborso resta tra quelli da inviare con la stessa', async () => {
    const keys: string[] = [];
    const { el, markPaid } = await setup(true, 'a', (init) => {
      keys.push(init.params.header['Idempotency-Key']);
      return Promise.resolve({ error: {}, response: new Response(null, { status: 503 }) });
    });
    await markPaid(0);
    expect(keys).toHaveLength(1);
    expect(keys[0]).toMatch(/^[0-9a-f-]{36}$/);
    const queued = await TestBed.inject(OutboxStore).all();
    expect(queued.map((i) => [i.id, i.groupId, i.sent, i.request.type])).toEqual([[keys[0], 'g1', true, 'transfer']]);
    expect(el.querySelector('[role="alert"]')).toBeNull();
  });

  it('creato: messaggio e dati ricaricati, niente in coda', async () => {
    const { markPaid } = await setup(true, 'a', () => Promise.resolve({ data: { id: 'e1' }, response: new Response(null, { status: 201 }) }));
    await markPaid(1);
    expect(TestBed.inject(GroupSession).changed).toHaveBeenCalledOnce();
    expect(await TestBed.inject(OutboxStore).all()).toEqual([]);
  });
});

describe('BalancesPage: i miei rimborsi', () => {
  const titles = (el: HTMLElement) => Array.from(el.querySelectorAll('.card__title')).map((t) => t.textContent.trim());

  it('i rimborsi di chi usa l\'app stanno prima dei membri, gli altri dopo', async () => {
    const { el } = await setup(true, 'b');
    expect(titles(el)).toEqual(['I tuoi rimborsi', 'Per membro', 'Rimborsi tra gli altri']);
    expect(el.querySelector('[data-testid="my-settlements"]')?.textContent).toContain('Bruno (tu)');
    // Tutti suoi: niente seconda scheda.
    expect(titles((await setup(true, 'a')).el)).toEqual(['I tuoi rimborsi', 'Per membro']);
    // Nessun rimborso suo.
    expect(titles((await setup(true, 'z')).el)).toEqual(['Per membro', 'Rimborsi suggeriti']);
  });

  it('«Altro importo» apre il form con chi dà e chi riceve; senza rete non c\'è', async () => {
    const link = (el: HTMLElement) => el.querySelector('[aria-label="Altro importo: Anna a Bruno"]');
    expect(link((await setup(true)).el)?.getAttribute('href')).toBe('/movimenti/nuovo?da=a&a=b');
    expect(link((await setup(false)).el)).toBeNull();
  });

  it('«Annulla» nell\'avviso elimina il rimborso appena registrato', async () => {
    const { markPaid, settle, deleted } = await setup(true, 'a', () => Promise.resolve({ data: { id: 'e1', version: 1 }, response: new Response(null, { status: 201 }) }));
    await markPaid(0);
    const toasts = TestBed.inject(Toasts);
    const undo = toasts.items().at(-1)!.action!;
    expect(undo.label).toBe('Annulla');
    undo.run();
    await settle();
    expect(deleted).toEqual([{ params: { path: { id: 'e1' }, query: { expectedVersion: 1 } } }]);
    expect(toasts.items().at(-1)!.text).toBe('Rimborso annullato.');
  });
});
