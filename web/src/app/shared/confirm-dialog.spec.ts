import { TestBed } from '@angular/core/testing';
import { Confirm } from '../core/ui/ui';
import { ConfirmDialog } from './confirm-dialog';

describe('ConfirmDialog', () => {
  beforeEach(() => {
    TestBed.resetTestingModule();
    // jsdom non implementa showModal/close.
    HTMLDialogElement.prototype.showModal ??= function (this: HTMLDialogElement) {
      this.setAttribute('open', '');
    };
    HTMLDialogElement.prototype.close ??= function (this: HTMLDialogElement) {
      this.removeAttribute('open');
    };
  });

  it('si apre dopo il render con il focus su "Annulla"', async () => {
    const fixture = TestBed.createComponent(ConfirmDialog);
    document.body.appendChild(fixture.nativeElement);
    fixture.detectChanges();
    const confirm = TestBed.inject(Confirm);
    const answer = confirm.ask({ title: 'Eliminare?', confirmLabel: 'Elimina', danger: true });
    fixture.detectChanges();
    await fixture.whenStable();
    fixture.detectChanges();
    const el = fixture.nativeElement as HTMLElement;
    expect(el.querySelector('dialog')?.hasAttribute('open')).toBe(true);
    expect(document.activeElement?.textContent?.trim()).toBe('Annulla');
    (document.activeElement as HTMLButtonElement).click();
    expect(await answer).toBe(false);
    fixture.nativeElement.remove();
  });

  it('la chiusura della domanda precedente non risponde a quella nuova; Esc sì', async () => {
    const fixture = TestBed.createComponent(ConfirmDialog);
    const dialog = (fixture.nativeElement as HTMLElement).querySelector('dialog')!;
    // jsdom non ha showModal/close: come nel browser, l'evento close arriva in un secondo momento.
    dialog.showModal = () => dialog.setAttribute('open', '');
    dialog.close = () => {
      dialog.removeAttribute('open');
      setTimeout(() => dialog.dispatchEvent(new Event('close')));
    };
    const confirm = TestBed.inject(Confirm);
    const render = async () => {
      fixture.detectChanges();
      await fixture.whenStable();
    };
    const first = confirm.ask({ title: 'Prima', confirmLabel: 'Sì' });
    await render();
    confirm.close(true);
    fixture.detectChanges();
    expect(await first).toBe(true);
    const second = confirm.ask({ title: 'Seconda', confirmLabel: 'Sì' });
    await new Promise((r) => setTimeout(r, 5));
    expect(confirm.pending()?.title).toBe('Seconda');
    await render();
    // Esc: è il browser a chiudere la finestra.
    dialog.close();
    expect(await second).toBe(false);
  });
});
