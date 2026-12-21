import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import { IDBFactory } from 'fake-indexeddb';
import { ApiError, type Entry, GroupApi } from '../core/http/api';
import { GroupSession } from '../core/group/session';
import { type GroupSnapshot, OFFLINE_IDB, OfflineStore } from '../core/offline/offline-store';
import { EntryListPage } from './entry-list';

const N = 250;
const entries = Array.from({ length: N }, (_, i) => ({
  id: `e${String(i).padStart(3, '0')}`,
  date: '2026-12-01',
  createdAt: new Date(Date.UTC(2026, 11, 1, 0, 0, N - i)).toISOString(),
  type: 'expense',
  description: `Spesa ${i}`,
  paidById: 'b',
  paidByName: 'Bruno',
  totalCents: 100,
  deletedAt: null,
  shares: [{ memberId: 'a', memberName: 'Anna', amountCents: 100 }],
})) as unknown as Entry[];

function setup() {
  TestBed.resetTestingModule();
  const state = { offline: false };
  const queries: Record<string, unknown>[] = [];
  const ok = (data: unknown) => Promise.resolve({ data, response: new Response(null, { status: 200 }) });
  const GET = (path: string, init?: { params: { query: { page: number; pageSize: number } } }) => {
    if (state.offline) return Promise.reject(new ApiError(0, 'Rete assente'));
    if (path === '/api/balances') return ok({ balances: [] });
    if (path !== '/api/entries') return ok([]);
    const { page, pageSize } = init!.params.query;
    queries.push(init!.params.query);
    return ok({ items: entries.slice((page - 1) * pageSize, page * pageSize), totalCount: N });
  };
  const session = {
    group: signal({ groupId: 'g1' }),
    version: signal(0),
    memberId: signal('a'),
    members: signal([{ id: 'a', name: 'Anna' }, { id: 'b', name: 'Bruno' }]),
    currency: signal('EUR'),
    readOnly: signal(false),
    loadState: signal('idle'),
    offline: signal(false),
  };
  TestBed.configureTestingModule({
    providers: [
      provideRouter([]),
      { provide: OFFLINE_IDB, useValue: new IDBFactory() },
      { provide: GroupApi, useValue: { client: { GET } } },
      { provide: GroupSession, useValue: session },
    ],
  });
  const open = async () => {
    const fixture = TestBed.createComponent(EntryListPage);
    const el = fixture.nativeElement as HTMLElement;
    const settle = async () => {
      for (let i = 0; i < 6; i++) {
        await new Promise((r) => setTimeout(r, 3));
        fixture.detectChanges();
      }
    };
    fixture.detectChanges();
    return {
      fixture,
      el,
      settle,
      rows: () => el.querySelectorAll('.entry').length,
      more: async () => {
        Array.from(el.querySelectorAll('button')).find((b) => b.textContent.includes('Carica altri'))!.click();
        await settle();
      },
      filters: async () => {
        el.querySelector<HTMLButtonElement>('[aria-controls="filtri"]')!.click();
        await settle();
      },
      select: (i: number) => el.querySelectorAll<HTMLSelectElement>('#filtri select')[i],
    };
  };
  return { state, session, queries, open, store: TestBed.inject(OfflineStore) };
}

describe('EntryListPage: si ritrova com\'era', () => {
  it('riaperta (tornando da un movimento) ha subito i filtri e tutti i movimenti già caricati', async () => {
    const t = setup();
    const first = await t.open();
    await first.settle();
    expect(first.rows()).toBe(100);
    await first.filters();
    first.select(0).value = 'b';
    first.select(0).dispatchEvent(new Event('change'));
    await first.settle();
    await first.more();
    expect(first.rows()).toBe(200);
    first.fixture.destroy();
    t.queries.length = 0;

    const back = await t.open();
    expect(back.rows()).toBe(200);
    // Le scelte mostrano il filtro attivo, non «Tutti».
    expect(back.select(0).value).toBe('b');
    await back.settle();
    expect(back.rows()).toBe(200);
    expect(t.queries).toEqual([expect.objectContaining({ page: 1, pageSize: 200, memberId: 'b' })]);
  });

  it('cambiando gruppo ricerca, filtri e movimenti dell\'altro spariscono', async () => {
    const t = setup();
    const p = await t.open();
    await p.settle();
    await p.filters();
    p.select(1).value = 'transfer';
    p.select(1).dispatchEvent(new Event('change'));
    await p.settle();
    t.queries.length = 0;
    t.session.group.set({ groupId: 'g2' });
    await p.settle();
    expect(p.el.querySelector('#filtri')).toBeNull();
    expect(p.el.querySelector('.toolbar .badge')).toBeNull();
    expect(t.queries.at(-1)).toEqual({ page: 1, pageSize: 100 });
  });

  it('senza rete anche i movimenti salvati si mostrano a pagine, con il totale del mese su tutti', async () => {
    const t = setup();
    await t.store.save({ groupId: 'g1', syncedAt: 'x', me: {}, members: [], balances: [], settlements: [], audit: [], entries } as unknown as GroupSnapshot);
    t.state.offline = true;
    const p = await t.open();
    await p.settle();
    expect(p.rows()).toBe(100);
    expect(p.el.querySelector('.month__total')?.textContent).toMatch(/250,00/);
    await p.more();
    await p.more();
    expect(p.rows()).toBe(N);
    expect(p.el.textContent).not.toContain('Carica altri');
  });
});
