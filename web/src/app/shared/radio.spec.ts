import { Component, signal } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { Radio } from './radio';

@Component({
  imports: [Radio],
  template: `<div role="radiogroup">
    @for (v of ['a', 'b', 'c']; track v) {
      <button type="button" [appRadio]="chosen() === v" (click)="chosen.set(v)">{{ v }}</button>
    }
  </div>`,
})
class Host {
  readonly chosen = signal('a');
}

describe('Radio', () => {
  it('le frecce, Home e Fine spostano il focus e scelgono; con Tab si entra solo sulla scelta attiva', () => {
    const fixture = TestBed.createComponent(Host);
    const el = fixture.nativeElement as HTMLElement;
    document.body.append(el);
    fixture.detectChanges();
    const radios = Array.from(el.querySelectorAll('button'));
    const press = (key: string) => {
      const e = new KeyboardEvent('keydown', { key, bubbles: true, cancelable: true });
      document.activeElement!.dispatchEvent(e);
      fixture.detectChanges();
      return { chosen: fixture.componentInstance.chosen(), focus: document.activeElement?.textContent, prevented: e.defaultPrevented };
    };
    expect(radios.map((r) => [r.getAttribute('role'), r.getAttribute('aria-checked'), r.tabIndex])).toEqual([
      ['radio', 'true', 0],
      ['radio', 'false', -1],
      ['radio', 'false', -1],
    ]);
    radios[0].focus();
    expect(press('ArrowRight')).toEqual({ chosen: 'b', focus: 'b', prevented: true });
    expect(press('ArrowDown')).toMatchObject({ chosen: 'c', focus: 'c' });
    expect(press('ArrowRight')).toMatchObject({ chosen: 'a', focus: 'a' });
    expect(press('ArrowLeft')).toMatchObject({ chosen: 'c', focus: 'c' });
    expect(press('Home')).toMatchObject({ chosen: 'a', focus: 'a' });
    expect(press('End')).toMatchObject({ chosen: 'c', focus: 'c' });
    expect(press('Tab')).toEqual({ chosen: 'c', focus: 'c', prevented: false });
    expect(radios.map((r) => r.tabIndex)).toEqual([-1, -1, 0]);
    el.remove();
  });
});
