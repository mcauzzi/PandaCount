import { Directive, ElementRef, inject, input } from '@angular/core';

/** Di quanto spostarsi con ogni tasto (Home e Fine: prima e ultima scelta). */
const STEPS: Record<string, number> = { ArrowRight: 1, ArrowDown: 1, ArrowLeft: -1, ArrowUp: -1, Home: -Infinity, End: Infinity };

/**
 * Una scelta di un gruppo con role="radiogroup", fatta con un pulsante: `<button [appRadio]="scelto" …>`.
 * Da tastiera si comporta come i radio nativi: con Tab si entra sulla scelta attiva, con le frecce (e Home/Fine)
 * si passa alle altre, che si attivano subito.
 */
@Directive({
  selector: '[appRadio]',
  host: {
    role: 'radio',
    '[attr.aria-checked]': 'appRadio()',
    '[tabIndex]': 'appRadio() ? 0 : -1',
    '(keydown)': 'move($event)',
  },
})
export class Radio {
  /** Questa è la scelta attiva. */
  readonly appRadio = input.required<boolean>();
  private readonly el = inject<ElementRef<HTMLElement>>(ElementRef).nativeElement;

  protected move(e: KeyboardEvent): void {
    const step = STEPS[e.key];
    if (!step || e.altKey || e.ctrlKey || e.metaKey || e.shiftKey) return;
    const radios = Array.from(this.el.closest('[role=radiogroup]')?.querySelectorAll<HTMLElement>('[role=radio]') ?? []);
    if (!radios.length) return;
    e.preventDefault();
    const next = Number.isFinite(step) ? (radios.indexOf(this.el) + step + radios.length) % radios.length : step < 0 ? 0 : radios.length - 1;
    radios[next].focus();
    radios[next].click();
  }
}
