import { computed, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { provideRouter } from '@angular/router';
import type { Member } from '../core/http/api';
import { GroupSession } from '../core/group/session';
import { Outbox } from '../core/offline/outbox';
import type { PendingEntry } from '../core/offline/outbox-store';
import { PendingEntries } from './pending-entries';

const members = [
  { id: 'a', name: 'Anna', isArchived: false, isProtected: false },
  { id: 'b', name: 'Bruno', isArchived: false, isProtected: true },
] as Member[];

const pending = (over: Partial<PendingEntry> = {}): PendingEntry => ({
  id: 'p1',
  groupId: 'g1',
  seq: 1,
  createdAt: '2026-12-01T10:00:00Z',
  updatedAt: '2026-12-01T10:00:00Z',
  memberId: 'b',
  groupCurrency: 'EUR',
  request: { date: '2026-12-01', type: 'expense', description: 'Regalo', paidById: 'b', totalCents: 3000, splitMode: 'equal', shares: [{ memberId: 'a' }, { memberId: 'b' }] },
  names: { a: 'Anna', b: 'Bruno' },
  status: 'failed',
  sent: true,
  attempts: 1,
  failure: 'member',
  error: 'Nome protetto.',
  ...over,
});

function setup(items: PendingEntry[], self: string | null, memberKeys: Record<string, string> = {}) {
  TestBed.resetTestingModule();
  const outbox = { active: signal(items), sending: signal(false), edit: vi.fn(() => Promise.resolve(null)), retry: vi.fn(() => Promise.resolve()) };
  const session = {
    group: signal({ groupId: 'g1', memberKeys }),
    members: signal(members),
    memberId: signal(self),
    self: computed(() => members.find((m) => m.id === self) ?? null),
    currency: signal('EUR'),
  };
  TestBed.configureTestingModule({ providers: [provideRouter([]), { provide: Outbox, useValue: outbox }, { provide: GroupSession, useValue: session }] });
  const fixture = TestBed.createComponent(PendingEntries);
  fixture.detectChanges();
  const el = fixture.nativeElement as HTMLElement;
  const buttons = () => Array.from(el.querySelectorAll('.pending__actions button, .pending__actions a')).map((b) => b.textContent.trim());
  const click = (text: string) => Array.from(el.querySelectorAll('button')).find((b) => b.textContent.includes(text))!.click();
  return { el, outbox, buttons, click };
}

describe('Movimenti da inviare rifiutati perché il nome è protetto', () => {
  it('al posto di «Riprova» si invia con il nome che si usa adesso', () => {
    const { outbox, buttons, click } = setup([pending()], 'a');
    expect(buttons()).toEqual(['Invia come Anna', 'Correggi', 'Scarta']);
    click('Invia come Anna');
    const { groupCurrency, request, names } = pending();
    expect(outbox.edit).toHaveBeenCalledWith('p1', { memberId: 'a', groupCurrency, request, names });
    expect(outbox.retry).not.toHaveBeenCalled();
  });

  it('chi guarda soltanto lo invia senza nome', () => {
    const { outbox, buttons, click } = setup([pending()], null);
    expect(buttons()[0]).toBe('Invia senza nome');
    click('Invia senza nome');
    expect(outbox.edit).toHaveBeenCalledWith('p1', expect.objectContaining({ memberId: null }));
  });

  it('se la chiave è arrivata su questo dispositivo, o il motivo è un altro, resta «Riprova»', () => {
    expect(setup([pending()], 'b', { b: 'chiave' }).buttons()[0]).toBe('Riprova');
    expect(setup([pending({ failure: 'invalid' })], 'a').buttons()[0]).toBe('Riprova');
  });

  it('«partono da soli» solo se qualcuno è davvero in attesa', () => {
    const note = (items: PendingEntry[]) => setup(items, 'a').el.querySelector('.pending__note')?.textContent;
    expect(note([pending()])).toContain('non sono stati inviati');
    expect(note([pending()])).not.toContain('partono da soli');
    expect(note([pending(), pending({ id: 'p2', status: 'pending', failure: null })])).toContain('partono da soli');
  });
});
