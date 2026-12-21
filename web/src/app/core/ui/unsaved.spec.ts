import { Component, inject } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Confirm } from './ui';
import { UnsavedChanges } from './unsaved';

@Component({ template: '' })
class Form {
  dirty = false;
  saving = false;
  constructor() {
    inject(UnsavedChanges).watch({ dirty: () => this.dirty, saving: () => this.saving });
  }
}

/** true se il browser chiederebbe conferma chiudendo la scheda. */
function closingTab(): boolean {
  const e = new Event('beforeunload', { cancelable: true });
  window.dispatchEvent(e);
  return e.defaultPrevented;
}

describe('UnsavedChanges', () => {
  beforeEach(() => TestBed.resetTestingModule());

  function setup() {
    const fixture = TestBed.createComponent(Form);
    return { fixture, form: fixture.componentInstance, unsaved: TestBed.inject(UnsavedChanges), confirm: TestBed.inject(Confirm) };
  }

  it('senza modifiche si esce senza domande', async () => {
    const { unsaved, confirm } = setup();
    expect(await unsaved.confirmLeave()).toBe(true);
    expect(confirm.pending()).toBeNull();
    expect(closingTab()).toBe(false);
  });

  it('con modifiche chiede: restando il form resta protetto, uscendo non lo chiede due volte', async () => {
    const { form, unsaved, confirm } = setup();
    form.dirty = true;
    expect(closingTab()).toBe(true);
    const stay = unsaved.confirmLeave();
    expect(confirm.pending()).toMatchObject({ title: 'Uscire senza salvare?', cancelLabel: 'Continua a scrivere', danger: true });
    confirm.close(false);
    expect(await stay).toBe(false);
    expect(unsaved.has()).toBe(true);

    const leave = unsaved.confirmLeave();
    confirm.close(true);
    expect(await leave).toBe(true);
    expect(await unsaved.confirmLeave()).toBe(true);
    expect(closingTab()).toBe(false);
  });

  it('durante il salvataggio avvisa solo chi chiude la scheda; chiuso il form non resta niente', async () => {
    const { fixture, form, unsaved } = setup();
    form.saving = true;
    expect(closingTab()).toBe(true);
    expect(await unsaved.confirmLeave()).toBe(true);
    form.dirty = true;
    fixture.destroy();
    expect(unsaved.has()).toBe(false);
    expect(closingTab()).toBe(false);
  });
});
