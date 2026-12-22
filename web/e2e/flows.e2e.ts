import type { Page } from '@playwright/test';
import { ADMIN_TOKEN, BASE_URL, enter, expect, listEntries, newGroup, test } from './helpers';

// Flussi d'uso di docs/flussi.md: link incollato da dentro l'app, rimborsi, gruppo vuoto, nome protetto,
// modulo corto sul telefono e codice QR del link personale.

async function rotate(name: string): Promise<string> {
  const headers = { Authorization: `Bearer ${ADMIN_TOKEN}` };
  const groups = (await (await fetch(`${BASE_URL}/api/admin/groups`, { headers })).json()) as {
    id: string;
    name: string;
  }[];
  const id = groups.find((g) => g.name === name)!.id;
  const res = await fetch(`${BASE_URL}/api/admin/groups/${id}/rotate-token`, {
    method: 'POST',
    headers,
  });
  return ((await res.json()) as { linkPath: string }).linkPath;
}

async function addExpense(page: Page, description: string, amount: string): Promise<void> {
  await page.getByRole('link', { name: 'Nuovo movimento' }).click();
  await page.getByLabel('Descrizione').fill(description);
  await page.getByLabel(/Importo/).fill(amount);
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await page.waitForURL('**/movimenti');
}

const paste = async (page: Page, linkPath: string) => {
  await page.getByLabel('Incolla il link del gruppo').fill(BASE_URL + linkPath);
  await page.getByRole('button', { name: 'Apri il gruppo' }).click();
};

test('un secondo gruppo si aggiunge incollando il link dal menu dei gruppi', async ({ page }) => {
  const first = await newGroup(`Primo ${Date.now()}`, ['Anna']);
  const secondName = `Secondo ${Date.now()}`;
  const second = await newGroup(secondName, ['Anna']);
  await enter(page, first.linkPath, 'Anna');
  await page.locator('.group-switch').click();
  await page.getByRole('link', { name: 'Aggiungi un gruppo' }).click();
  await page.waitForURL('**/aggiungi-gruppo');
  await paste(page, second.linkPath);
  await page.waitForURL('**/chi-sei');
  await expect(page.locator('.group-switch__name')).toHaveText(secondName);
  await page.getByRole('button', { name: 'Anna' }).click();
  await page.goto('/gruppo');
  await expect(page.getByRole('button', { name: 'Apri', exact: true })).toHaveCount(1);
  await expect(page.getByRole('link', { name: 'Aggiungi un gruppo' })).toBeVisible();
});

test('link rigenerato: incollando quello nuovo restano nome protetto e movimento in coda', async ({
  context,
  page,
  guard,
}) => {
  const name = `Rigenerato ${Date.now()}`;
  const g = await newGroup(name, ['Anna', 'Bruno']);
  await enter(page, g.linkPath, 'Anna');
  await page.goto('/membri');
  await page.getByRole('button', { name: 'Proteggi il mio nome su questo dispositivo' }).click();
  await expect(page.getByRole('heading', { name: 'Nome protetto' })).toBeVisible();
  await page.getByRole('link', { name: 'Movimenti' }).first().click();
  await expect(page.getByText('Non ci sono ancora movimenti.')).toBeVisible();

  guard.allow(/net::ERR_INTERNET_DISCONNECTED|net::ERR_FAILED|Failed to load resource|401/);
  await context.setOffline(true);
  await addExpense(page, 'Ombrellone', '18');
  await expect(page.locator('.pending__item')).toHaveCount(1);
  const link = await rotate(name);
  await context.setOffline(false);
  await page.goto('/movimenti');
  await page.waitForURL('**/link-non-valido');

  // Togliere il gruppo farebbe perdere tutte e due le cose: lo si dice.
  await page.getByRole('button', { name: /^Rimuovi/ }).click();
  const dialog = page.getByRole('dialog');
  await expect(dialog).toContainText('non è ancora stato inviato');
  await expect(dialog).toContainText('la chiave del tuo nome protetto');
  await dialog.getByRole('button', { name: 'Annulla' }).click();
  await expect(dialog).toBeHidden();

  await paste(page, link);
  await page.waitForURL('**/movimenti');
  await expect(page.getByRole('link', { name: 'Sei Anna, nome protetto. Cambia' })).toBeVisible();
  await expect(page.locator('.pending__item')).toHaveCount(0);
  await expect(page.locator('.entry').filter({ hasText: 'Ombrellone' })).toBeVisible();
  const token = link.split('#')[1];
  expect((await listEntries(token)).items.map((e) => e.description)).toEqual(['Ombrellone']);
});

test('nome protetto da un altro dispositivo: il movimento si invia con il nome di adesso', async ({
  browser,
  page,
  guard,
}) => {
  const g = await newGroup(`Invia come ${Date.now()}`, ['Anna', 'Bruno']);
  await enter(page, g.linkPath, 'Bruno');
  await page.getByRole('link', { name: 'Nuovo movimento' }).click();
  await page.getByLabel('Descrizione').fill('Regalo');
  await page.getByLabel(/Importo/).fill('30');

  const other = await browser.newContext();
  const tablet = await other.newPage();
  await enter(tablet, g.linkPath, 'Bruno');
  await tablet.goto('/membri');
  await tablet.getByRole('button', { name: 'Proteggi il mio nome su questo dispositivo' }).click();
  await expect(tablet.getByRole('heading', { name: 'Nome protetto' })).toBeVisible();
  await other.close();

  guard.allow(/403/);
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await page.waitForURL('**/chi-sei');
  await page.getByRole('button', { name: 'Anna' }).click();
  const item = page.locator('.pending__item');
  await expect(item).toContainText('non inviato');
  await expect(item.getByRole('button', { name: 'Riprova' })).toHaveCount(0);
  await item.getByRole('button', { name: 'Invia come Anna' }).click();
  await expect(item).toHaveCount(0);
  expect((await listEntries(g.token)).items.map((e) => e.description)).toEqual(['Regalo']);
});

test('saldi: rimborso di un altro importo, e «Annulla» dopo «Segna come pagato»', async ({
  page,
}) => {
  const g = await newGroup(`Rimborsi ${Date.now()}`, ['Anna', 'Bruno']);
  await enter(page, g.linkPath, 'Bruno');
  await addExpense(page, 'Baita', '80');
  await page.goto('/chi-sei');
  await page.getByRole('button', { name: 'Anna' }).click();
  await page.waitForURL('**/movimenti');
  await page.goto('/saldi');
  const mine = page.getByTestId('my-settlements');
  await expect(mine).toContainText('40,00');

  await mine.getByRole('link', { name: 'Altro importo: Anna a Bruno' }).click();
  await page.getByLabel(/Importo/).fill('15');
  await expect(page.locator('.remainder')).toContainText('Anna dà 15,00 € a Bruno');
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await page.waitForURL('**/saldi');
  await expect(mine).toContainText('25,00');

  await mine.getByRole('button', { name: 'Segna come pagato: Anna a Bruno' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Segna come pagato' }).click();
  await expect(page.getByText('Tutti in pari, niente da rimborsare.')).toBeVisible();
  await page.locator('.toast').getByRole('button', { name: 'Annulla' }).click();
  await expect(page.getByText('Rimborso annullato.')).toBeVisible();
  await expect(mine).toContainText('25,00');
});

test('saldi: «Altro importo» con chi è archiviato apre il rimborso, non una spesa', async ({
  page,
}) => {
  const g = await newGroup(`Archiviato ${Date.now()}`, ['Anna', 'Bruno']);
  await enter(page, g.linkPath, 'Bruno');
  await addExpense(page, 'Baita', '80');
  const headers = { Authorization: `Bearer ${g.token}` };
  const members = (await (await page.request.get('/api/members', { headers })).json()) as {
    id: string;
    name: string;
  }[];
  const anna = members.find((m) => m.name === 'Anna')!;
  const archived = await page.request.put(`/api/members/${anna.id}`, {
    headers,
    data: { isArchived: true },
  });
  expect(archived.ok()).toBe(true);

  await page.goto('/saldi');
  const mine = page.getByTestId('my-settlements');
  await mine.getByRole('link', { name: 'Altro importo: Anna a Bruno' }).click();
  await page.getByLabel(/Importo/).fill('15');
  await expect(page.locator('.remainder')).toContainText('Anna dà 15,00 € a Bruno');
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await page.waitForURL('**/saldi');
  await expect(mine).toContainText('25,00');
});

test('gruppo vuoto: si importa prima di dire chi si è, e i nomi arrivano dal file', async ({
  page,
}) => {
  const g = await newGroup(`Vuoto ${Date.now()}`);
  await page.goto(g.linkPath);
  await page.waitForURL('**/chi-sei');
  await page.getByRole('link', { name: 'Importa da Tricount' }).click();
  await page.waitForURL('**/importa');
  await page.locator('input[type=file]').setInputFiles({
    name: 'spese.json',
    mimeType: 'application/json',
    buffer: Buffer.from(
      JSON.stringify([
        {
          date: '2026-12-01',
          type: 'expense',
          description: 'Pane',
          paid_by: 'Anna',
          total: 4,
          shares: { Anna: 2, Bruno: 2 },
        },
      ]),
    ),
  });
  await page.getByRole('button', { name: 'Importa 1 movimento' }).click();
  await page.getByRole('link', { name: 'Vai ai saldi' }).click();
  await page.waitForURL('**/chi-sei');
  await page.getByRole('button', { name: 'Bruno' }).click();
  await expect(page.locator('.entry')).toContainText('Pane');
});

test("aggiunta una spesa, l'avviso non copre «Nuovo»", async ({ page, isMobile }) => {
  test.skip(!isMobile, 'Il pulsante flottante è solo sul telefono.');
  const g = await newGroup(`Avviso ${Date.now()}`, ['Anna', 'Bruno']);
  await enter(page, g.linkPath, 'Anna');
  await addExpense(page, 'Gelati', '15');
  const toast = (await page.locator('.toast').boundingBox())!;
  const fab = (await page.locator('.fab').boundingBox())!;
  expect(toast.y + toast.height).toBeLessThanOrEqual(fab.y);
  await page.locator('.fab').click();
  await page.waitForURL('**/movimenti/nuovo');
});

test('nuovo movimento: «Diviso tra» sta nella prima schermata, categoria in «Altri dettagli»', async ({
  page,
  isMobile,
}) => {
  test.skip(!isMobile, 'Conta lo spazio sul telefono.');
  const g = await newGroup(`Modulo ${Date.now()}`, ['Anna', 'Bruno']);
  await enter(page, g.linkPath, 'Anna');
  await page.getByRole('link', { name: 'Nuovo movimento' }).click();
  await expect(page.getByRole('group', { name: 'Diviso tra' })).toBeVisible();
  const split = (await page.locator('.split__legend').boundingBox())!;
  const footer = (await page.locator('.form__footer').boundingBox())!;
  expect(split.y + split.height).toBeLessThanOrEqual(footer.y);

  await expect(page.getByLabel(/^Categoria/)).toBeHidden();
  await page.getByText('Altri dettagli').click();
  await page.getByLabel(/^Categoria/).fill('Cibo');
  await page.getByLabel('Descrizione').fill('Pane');
  await page.getByLabel(/Importo/).fill('4');
  await page.getByRole('button', { name: 'Aggiungi' }).click();
  await page.waitForURL('**/movimenti');
  // In modifica si riapre da solo: c'è già qualcosa dentro.
  await page.locator('.entry').click();
  await page.getByRole('link', { name: 'Modifica' }).click();
  await expect(page.getByLabel(/^Categoria/)).toBeVisible();
  await expect(page.getByLabel(/^Categoria/)).toHaveValue('Cibo');
});

test('link personale: il codice QR compare insieme al link', async ({ page }) => {
  const g = await newGroup(`Codice ${Date.now()}`, ['Anna']);
  await enter(page, g.linkPath, 'Anna');
  await page.goto('/membri');
  await page.getByRole('button', { name: 'Proteggi il mio nome su questo dispositivo' }).click();
  await page.getByRole('button', { name: 'Usa il mio nome su un altro dispositivo' }).click();
  await expect(page.getByTestId('personal-link')).toHaveValue(/#/);
  await expect(page.getByRole('img', { name: 'Codice QR del link personale' })).toBeVisible();
  await page.getByRole('button', { name: 'Nascondi' }).click();
  await expect(page.getByRole('img', { name: 'Codice QR del link personale' })).toHaveCount(0);
});
