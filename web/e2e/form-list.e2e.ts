import type { Page } from '@playwright/test';
import { BASE_URL, enter, expect, listEntries, newGroup, test } from './helpers';

// Form con modifiche non salvate, rimborso tra due persone diverse, elenco ritrovato com'era. Gira anche con lo
// schermo di un telefono (progetto «mobile»).

/** Movimenti già presenti, dall'API: abbastanza da scorrere e da avere più di una pagina. */
async function seed(token: string, count: number): Promise<void> {
  const headers = { 'Content-Type': 'application/json', Authorization: `Bearer ${token}` };
  const members = (await (await fetch(`${BASE_URL}/api/members`, { headers })).json()) as {
    id: string;
    name: string;
  }[];
  for (let i = 0; i < count; i += 10) {
    await Promise.all(
      Array.from({ length: Math.min(10, count - i) }, async (_, k) => {
        const n = i + k;
        const res = await fetch(`${BASE_URL}/api/entries`, {
          method: 'POST',
          headers,
          body: JSON.stringify({
            date: `2026-0${1 + (n % 3)}-${String(10 + (n % 18))}`,
            type: 'expense',
            description: `Spesa ${n}`,
            paidById: members[n % members.length].id,
            totalCents: 1000,
            splitMode: 'equal',
            shares: members.map((m) => ({ memberId: m.id })),
          }),
        });
        if (!res.ok) throw new Error(`POST /api/entries → ${res.status}`);
      }),
    );
  }
}

const leaveDialog = (page: Page) =>
  page.getByRole('dialog').filter({ hasText: 'Uscire senza salvare?' });

test('form con modifiche: uscire chiede conferma, anche col tasto Indietro; dopo il salvataggio no', async ({
  page,
}) => {
  const g = await newGroup(`Form e2e ${Date.now()}`, ['Anna', 'Bruno']);
  await enter(page, g.linkPath, 'Anna');

  // Niente di scritto: si esce subito.
  await page.getByRole('link', { name: 'Nuovo movimento' }).click();
  await page.getByRole('link', { name: 'Annulla' }).click();
  await page.waitForURL('**/movimenti');

  await page.getByRole('link', { name: 'Nuovo movimento' }).click();
  await page.getByLabel('Descrizione').fill('Cena da non perdere');
  await page.getByRole('link', { name: 'Annulla' }).click();
  await leaveDialog(page).getByRole('button', { name: 'Continua a scrivere' }).click();
  await expect(page).toHaveURL(/\/movimenti\/nuovo$/);
  await expect(page.getByLabel('Descrizione')).toHaveValue('Cena da non perdere');

  // Tasto Indietro del telefono o del browser: stessa domanda, e la cronologia resta giusta.
  await page.goBack();
  await leaveDialog(page).getByRole('button', { name: 'Continua a scrivere' }).click();
  await expect(page).toHaveURL(/\/movimenti\/nuovo$/);
  await expect(page.getByLabel('Descrizione')).toHaveValue('Cena da non perdere');
  await page.goBack();
  await leaveDialog(page).getByRole('button', { name: 'Esci senza salvare' }).click();
  await expect(page).toHaveURL(/\/movimenti$/);

  // Salvato: nessuna domanda, e nemmeno un secondo movimento.
  await page.getByRole('link', { name: 'Nuovo movimento' }).click();
  await page.getByLabel('Descrizione').fill('Cena salvata');
  await page.getByLabel(/Importo/).fill('20');
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await page.waitForURL(/\/movimenti\/[0-9a-f-]{36}$/);
  await expect(page.getByRole('dialog')).toHaveCount(0);
  expect((await listEntries(g.token)).items.map((e) => e.description)).toEqual(['Cena salvata']);
});

test('rimborso: scegliendo in «Da» chi era in «A» i due si scambiano', async ({ page }) => {
  const g = await newGroup(`Rimborso e2e ${Date.now()}`, ['Anna', 'Bruno', 'Carla']);
  await enter(page, g.linkPath, 'Anna');
  await page.goto('/movimenti/nuovo');
  await page.getByRole('radio', { name: 'Rimborso' }).click();
  const field = (label: string) =>
    page
      .locator('label.field')
      .filter({ has: page.locator('.field__label').getByText(label, { exact: true }) })
      .locator('select');
  const from = field('Da');
  const to = field('A');
  await expect(from.locator('option:checked')).toHaveText(/^\s*Anna/);
  await to.selectOption({ label: 'Bruno' });
  await from.selectOption({ label: 'Bruno' });
  await expect(to.locator('option:checked')).toHaveText(/^\s*Anna/);
  await page.getByLabel(/Importo/).fill('15');
  await expect(page.locator('.remainder')).toContainText('Bruno dà');
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await page.waitForURL(/\/movimenti\/[0-9a-f-]{36}$/);
  await page.goto('/saldi');
  await expect(page.locator('.balance').filter({ hasText: 'Bruno' })).toContainText('+15,00');
  await expect(page.locator('.balance').filter({ hasText: 'Anna' })).toContainText('−15,00');
});

test("elenco: tornando da un movimento si ritrovano filtro, pagine caricate e punto dell'elenco", async ({
  page,
}) => {
  const g = await newGroup(`Elenco e2e ${Date.now()}`, ['Anna', 'Bruno']);
  await seed(g.token, 260);
  await enter(page, g.linkPath, 'Anna');
  const rows = page.locator('.entry');
  await expect(rows).toHaveCount(100);
  await page.getByRole('button', { name: /^Filtri/ }).click();
  await page.locator('#filtri select').first().selectOption({ label: 'Bruno' });
  await expect(rows.first()).toContainText('Bruno');
  await page.getByRole('button', { name: 'Carica altri' }).click();
  await expect(rows).toHaveCount(200);

  const target = rows.nth(110);
  const title = (await target.locator('.entry__title').innerText()).trim();
  await target.scrollIntoViewIfNeeded();
  const before = (await target.boundingBox())!.y;
  await target.click();
  await expect(page.getByRole('heading', { level: 1 })).toHaveText(title);
  await page.goBack();

  await expect(rows).toHaveCount(200);
  await expect(page.locator('#filtri select').first().locator('option:checked')).toHaveText(
    'Bruno',
  );
  await expect(rows.nth(110)).toBeInViewport();
  await expect
    .poll(async () => Math.abs((await rows.nth(110).boundingBox())!.y - before))
    .toBeLessThan(40);
});
