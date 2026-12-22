import { Component } from '@angular/core';
import { TestBed } from '@angular/core/testing';
import { encode } from 'uqr';
import { QrCode, qrPath } from './qr-code';

@Component({
  imports: [QrCode],
  template: `<app-qr-code text="https://example.test/g#abc" label="Codice di prova" />`,
})
class Host {}

/** Rimette i moduli del tracciato in una griglia. */
function draw(d: string, size: number): boolean[][] {
  const grid = Array.from({ length: size }, () => new Array<boolean>(size).fill(false));
  for (const [, x, y, w] of d.matchAll(/M(\d+) (\d+)h(\d+)v1h-\3z/g)) for (let i = 0; i < Number(w); i++) grid[Number(y)][Number(x) + i] = true;
  return grid;
}

describe('QrCode', () => {
  it('unisce i moduli vicini della stessa riga', () => {
    expect(
      qrPath([
        [true, true, false, true],
        [false, false, false, false],
        [false, true, true, true],
      ]),
    ).toBe('M0 0h2v1h-2zM3 0h1v1h-1zM1 2h3v1h-3z');
  });

  it('disegna tutti i moduli del testo, con il bordo chiaro di 4 e il nome per i lettori di schermo', () => {
    const fixture = TestBed.createComponent(Host);
    fixture.detectChanges();
    const svg = (fixture.nativeElement as HTMLElement).querySelector('svg')!;
    const expected = encode('https://example.test/g#abc', { ecc: 'L', border: 4 });
    expect(svg.getAttribute('viewBox')).toBe(`0 0 ${expected.size} ${expected.size}`);
    expect(svg.getAttribute('aria-label')).toBe('Codice di prova');
    const drawn = draw(svg.querySelector('path')!.getAttribute('d')!, expected.size);
    expect(drawn).toEqual(expected.data);
    expect(drawn.slice(0, 4).flat().some(Boolean)).toBe(false);
  });
});
