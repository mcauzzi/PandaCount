import { signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { IDBFactory } from 'fake-indexeddb';
import { DeviceGroups } from '../group/device-groups';
import { GroupSession } from '../group/session';
import { type Entry, GroupApi } from '../http/api';
import { OFFLINE_IDB, OfflineStore } from './offline-store';
import { OfflineSync } from './offline-sync';

// Quante richieste fa una sincronizzazione, secondo quello che è cambiato sul server.

interface Ev {
  id: number;
  entityType: string;
  entityId: string | null;
}

function setup() {
  TestBed.resetTestingModule();
  const server = {
    entries: Array.from({ length: 700 }, (_, i) => ({ id: `e${i}`, date: '2026-12-01', createdAt: '2026-12-01T10:00:00Z', description: `v1 ${i}`, deletedAt: null as string | null })),
    audit: [{ id: 1, entityType: 'group', entityId: 'g1' }] as Ev[],
  };
  const calls: string[] = [];
  const page = <T>(items: T[], q: { page: number; pageSize: number }) => ({ items: items.slice((q.page - 1) * q.pageSize, q.page * q.pageSize), totalCount: items.length });
  const GET = (path: string, init: { params?: { query?: { page: number; pageSize: number }; path?: { id: string } } }) => {
    const q = init.params?.query;
    calls.push(q?.pageSize ? `${path} ${q.pageSize}` : path);
    const id = init.params?.path?.id;
    const found = id ? server.entries.find((e) => e.id === id) : null;
    if (id && !found) return Promise.resolve({ error: {}, response: new Response(null, { status: 404 }) });
    const data =
      path === '/api/audit'
        ? page([...server.audit].sort((a, b) => b.id - a.id), q!)
        : path === '/api/entries'
          ? page(server.entries, q!)
          : path === '/api/entries/{id}'
            ? { ...found }
            : path === '/api/me'
              ? { group: { id: 'g1', name: 'Gita', currency: 'EUR' }, member: null }
              : path === '/api/balances'
                ? { balances: [{ memberId: 'a', balanceCents: server.audit.length }] }
                : [];
    return Promise.resolve({ data, response: new Response(null, { status: 200 }) });
  };
  const group = { groupId: 'g1', token: 'tok', memberId: null, name: 'Gita' };
  TestBed.configureTestingModule({
    providers: [
      { provide: OFFLINE_IDB, useValue: new IDBFactory() },
      { provide: GroupApi, useValue: { client: { GET } } },
      { provide: DeviceGroups, useValue: { groups: signal([group]) } },
      { provide: GroupSession, useValue: { group: signal(group), version: signal(0), loadState: signal('idle'), offline: signal(false) } },
    ],
  });
  return { server, calls, sync: TestBed.inject(OfflineSync), store: TestBed.inject(OfflineStore) };
}

describe('OfflineSync: si scarica solo quello che è cambiato', () => {
  it('nessun evento nuovo: una sola richiesta piccola, i dati restano e la data si aggiorna', async () => {
    const t = setup();
    await t.sync.run();
    expect(t.calls.filter((c) => c === '/api/entries 500')).toHaveLength(2);
    const first = await t.store.group('g1');
    await new Promise((r) => setTimeout(r, 2));
    t.calls.length = 0;
    await t.sync.run();
    expect(t.calls).toEqual(['/api/audit 20']);
    expect(Date.parse((await t.store.group('g1'))!.syncedAt)).toBeGreaterThan(Date.parse(first!.syncedAt));
    expect(await t.store.entries('g1')).toHaveLength(700);
  });

  it('pochi movimenti cambiati, aggiunti o eliminati: si rileggono quelli, con saldi e attività', async () => {
    const t = setup();
    await t.sync.run();
    t.server.entries[3] = { ...t.server.entries[3], description: 'v2' };
    t.server.entries[4] = { ...t.server.entries[4], deletedAt: '2026-12-02T10:00:00Z' };
    t.server.entries.push({ id: 'nuovo', date: '2026-12-02', createdAt: '2026-12-02T10:00:00Z', description: 'nuovo', deletedAt: null });
    t.server.audit.push(...['e3', 'e4', 'nuovo', 'e3'].map((entityId, i) => ({ id: i + 2, entityType: 'entry', entityId })));
    t.calls.length = 0;
    await t.sync.run();
    expect(t.calls.filter((c) => c === '/api/entries/{id}')).toHaveLength(3);
    expect(t.calls).not.toContain('/api/entries 500');
    const saved = new Map((await t.store.entries('g1')).map((e: Entry) => [e.id, e]));
    expect(saved.size).toBe(701);
    expect(saved.get('e3')?.description).toBe('v2');
    expect(saved.get('e4')?.deletedAt).not.toBeNull();
    const group = await t.store.group('g1');
    expect(group?.audit.map((e) => e.id)).toEqual([5, 4, 3, 2, 1]);
    expect(group?.balances[0].balanceCents).toBe(5);
  });

  it.each([
    ['un membro cambiato (i nomi stanno nei movimenti)', (s: ReturnType<typeof setup>['server']) => s.audit.push({ id: 2, entityType: 'member', entityId: 'a' })],
    ['troppi eventi per sapere se se ne è perso qualcuno', (s: ReturnType<typeof setup>['server']) => s.audit.push(...Array.from({ length: 30 }, (_, i) => ({ id: i + 2, entityType: 'entry', entityId: `e${i}` })))],
    [
      'i conti non tornano con quelli del server',
      (s: ReturnType<typeof setup>['server']) => {
        s.entries.push({ ...s.entries[0], id: 'altro' });
        s.audit.push({ id: 2, entityType: 'entry', entityId: 'e0' });
      },
    ],
    ['un movimento che non c\'è più', (s: ReturnType<typeof setup>['server']) => s.audit.push({ id: 2, entityType: 'entry', entityId: 'sparito' })],
  ])('si riscarica tutto con %s', async (_, change) => {
    const t = setup();
    await t.sync.run();
    change(t.server);
    t.calls.length = 0;
    await t.sync.run();
    expect(t.calls.filter((c) => c === '/api/entries 500')).toHaveLength(2);
    expect(await t.store.entries('g1')).toHaveLength(t.server.entries.length);
    expect((await t.store.group('g1'))?.audit).toHaveLength(t.server.audit.length);
  });
});
