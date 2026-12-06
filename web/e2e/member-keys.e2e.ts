import type { Page } from '@playwright/test';
import { ADMIN_TOKEN, BASE_URL, enter, expect, newGroup, test } from './helpers';

// Nome protetto da una chiave salvata sul dispositivo: proteggere, altro dispositivo rifiutato, link
// personale, reset dall'amministrazione.

const KEY = /^[A-Za-z0-9_-]{43}$/;

interface Saved {
  token: string;
  memberId: string | null;
  memberKeys?: Record<string, string>;
}

/** Il gruppo salvato in localStorage (uno solo in questi test). */
async function saved(page: Page): Promise<Saved> {
  return page.evaluate(() => (JSON.parse(localStorage.getItem('pandacount.groups') ?? '[]') as Saved[])[0]);
}

async function me(token: string, headers: Record<string, string>): Promise<{ status: number; body: { code?: string; member?: { name: string; isProtected: boolean } | null } }> {
  const res = await fetch(`${BASE_URL}/api/me`, { headers: { Authorization: `Bearer ${token}`, ...headers } });
  return { status: res.status, body: await res.json() };
}

/** Tutto il testo che il browser ha messo in Cache Storage (file dell'app compresi). */
async function cacheStorageText(page: Page): Promise<string> {
  return page.evaluate(async () => {
    let text = '';
    for (const name of await caches.keys()) {
      const cache = await caches.open(name);
      for (const req of await cache.keys()) {
        text += `${req.url}\n`;
        if (req.url.includes('/api/')) text += await (await cache.match(req))!.text();
      }
    }
    return text;
  });
}

test('proteggere il nome, altro dispositivo rifiutato, link personale, reset dall’amministrazione', async ({ browser, page, guard }) => {
  const groupName = `Nomi protetti e2e ${Date.now()}`;
  const group = await newGroup(groupName, ['Anna', 'Bruno']);

  // 1. Telefono: Anna sceglie il suo nome e lo protegge.
  await enter(page, group.linkPath, 'Anna');
  await page.getByRole('link', { name: 'Sei Anna. Cambia' }).click();
  await page.waitForURL('**/chi-sei');
  await page.getByLabel('Nome di questo dispositivo (facoltativo)').fill('Telefono');
  await page.getByRole('button', { name: 'Proteggi il mio nome su questo dispositivo' }).click();
  await expect(page.getByText('Nome protetto: «Anna» adesso si usa solo da questo dispositivo.')).toBeVisible();
  await expect(page.getByRole('heading', { name: 'Nome protetto' })).toBeVisible();
  await expect(page.getByRole('button', { name: /Anna.*protetto/ })).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sei Anna, nome protetto. Cambia' })).toBeVisible();
  const device = page.locator('.list__item', { hasText: 'Telefono' });
  await expect(device).toContainText('questo dispositivo');
  await expect(page.getByText('1 dispositivo', { exact: true })).toBeVisible();

  // La chiave sta in localStorage accanto al token; non è in un URL né in Cache Storage.
  const phone = await saved(page);
  const annaId = phone.memberId!;
  const phoneKey = phone.memberKeys![annaId];
  expect(phoneKey).toMatch(KEY);
  expect(page.url()).not.toContain(phoneKey);
  const cached = await cacheStorageText(page);
  expect(cached).not.toContain(phoneKey);
  expect(cached).not.toContain('/api/');

  // Il server accetta il nome solo con la chiave.
  expect((await me(group.token, { 'X-PandaCount-Member': annaId })).body.code).toBe('member_key_required');
  expect((await me(group.token, { 'X-PandaCount-Member': annaId })).status).toBe(403);
  const verified = await me(group.token, { 'X-PandaCount-Member': annaId, 'X-PandaCount-Member-Key': phoneKey });
  expect(verified.status).toBe(200);
  expect(verified.body.member).toMatchObject({ name: 'Anna', isProtected: true });

  // Nello storico l'evento è di Anna, verificato.
  await page.goto('/attivita');
  const protectedEvent = page.locator('.event', { hasText: 'ha protetto il nome' });
  await expect(protectedEvent).toContainText('Anna');
  await expect(protectedEvent).toContainText('verificato');
  await expect(protectedEvent).toContainText('Dispositivo: Telefono');

  // 2. Un secondo dispositivo con il link del gruppo: il nome protetto non si può scegliere.
  const tabletContext = await browser.newContext();
  const tablet = await tabletContext.newPage();
  await tablet.goto(group.linkPath);
  await tablet.waitForURL('**/chi-sei');
  await tablet.getByRole('button', { name: /Anna.*protetto/ }).click();
  await expect(tablet.getByRole('alert')).toContainText(
    'Il nome «Anna» è protetto: aprilo dal link personale o chiedi all\'amministrazione di azzerarlo.',
  );
  await expect(tablet).toHaveURL(/\/chi-sei$/);
  expect((await saved(tablet)).memberId).toBeNull();
  // Gli altri nomi restano liberi; un membro protetto non lo rinomina né lo archivia nessun altro.
  await tablet.getByRole('button', { name: 'Bruno' }).click();
  await tablet.waitForURL('**/movimenti');
  await tablet.goto('/membri');
  await expect(tablet.getByRole('button', { name: 'Rinomina Bruno' })).toBeVisible();
  await expect(tablet.getByRole('button', { name: 'Rinomina Anna' })).toHaveCount(0);
  await expect(tablet.getByRole('button', { name: 'Archivia Anna' })).toHaveCount(0);
  await expect(tablet.locator('.member-row', { hasText: 'Anna' })).toContainText('protetto');
  await expect(tablet.getByRole('button', { name: 'Proteggi il mio nome su questo dispositivo' })).toBeVisible(); // per Bruno

  // 3. Telefono: link personale per un altro dispositivo, con l'avviso.
  await page.goto('/membri');
  await page.getByRole('button', { name: 'Usa il mio nome su un altro dispositivo' }).click();
  await expect(page.getByText('Chi ha questo link può usare il tuo nome.')).toBeVisible();
  const personalLink = await page.getByTestId('personal-link').inputValue();
  const [linkToken, linkMember, linkKey] = new URL(personalLink).hash.slice(1).split('.');
  expect(linkToken).toBe(group.token);
  expect(linkMember).toBe(annaId);
  expect(linkKey).toMatch(KEY);
  expect(linkKey).not.toBe(phoneKey);
  await expect(page.getByText('Link personale non ancora usato')).toBeVisible();
  expect(page.url()).not.toContain(linkKey);

  // 4. Il portatile apre il link personale: entra già come Anna, con una chiave tutta sua.
  const laptopContext = await browser.newContext();
  const laptop = await laptopContext.newPage();
  await laptop.goto(new URL(personalLink).pathname + new URL(personalLink).hash);
  await laptop.waitForURL('**/movimenti');
  await expect(laptop).not.toHaveURL(/#/);
  await expect(laptop.getByText('Su questo dispositivo adesso sei «Anna».')).toBeVisible();
  await expect(laptop.getByRole('link', { name: 'Sei Anna, nome protetto. Cambia' })).toBeVisible();
  const laptopSaved = await saved(laptop);
  expect(laptopSaved.memberId).toBe(annaId);
  const laptopKey = laptopSaved.memberKeys![annaId];
  expect(laptopKey).toMatch(KEY);
  expect(laptopKey).not.toBe(linkKey);
  expect(laptopKey).not.toBe(phoneKey);
  expect(JSON.stringify(laptopSaved)).not.toContain(linkKey);
  // Dal portatile Anna scrive come membro verificato.
  await laptop.goto('/membri');
  await laptop.getByRole('button', { name: 'Rinomina Bruno' }).click();
  await laptop.getByLabel('Nuovo nome di Bruno').fill('Bruno B.');
  await laptop.getByRole('button', { name: 'Salva' }).click();
  await expect(laptop.getByText('Nome aggiornato.')).toBeVisible();
  await laptop.goto('/attivita');
  const renameEvent = laptop.locator('.event', { hasText: 'ha modificato il membro' });
  await expect(renameEvent).toContainText('verificato');
  await expect(laptop.locator('.event', { hasText: 'ha aggiunto un dispositivo al nome protetto' })).toContainText('dal link personale');

  // Il link personale vale una volta sola: riaperto altrove, il gruppo si apre ma si resta su "Chi sei?".
  const strangerContext = await browser.newContext();
  const stranger = await strangerContext.newPage();
  await stranger.goto(new URL(personalLink).pathname + new URL(personalLink).hash);
  await stranger.waitForURL('**/chi-sei');
  await expect(stranger.getByRole('alert')).toContainText('Questo link personale è già stato usato o è scaduto');
  expect((await saved(stranger)).memberKeys).toBeUndefined();
  expect((await saved(stranger)).memberId).toBeNull();

  // 5. App installata (es. iPhone): un altro link personale incollato nella pagina di benvenuto.
  await page.reload();
  await expect(page.getByText('2 dispositivi', { exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Usa il mio nome su un altro dispositivo' }).click();
  const secondLink = await page.getByTestId('personal-link').inputValue();
  expect(secondLink).not.toBe(personalLink);
  const installedContext = await browser.newContext();
  const installed = await installedContext.newPage();
  await installed.goto('/');
  await installed.getByLabel('Incolla il link del gruppo').fill(secondLink);
  await installed.getByRole('button', { name: 'Apri il gruppo' }).click();
  await installed.waitForURL('**/movimenti');
  await expect(installed).not.toHaveURL(/#/);
  await expect(installed.getByRole('link', { name: 'Sei Anna, nome protetto. Cambia' })).toBeVisible();
  await page.reload();
  await expect(page.getByText('3 dispositivi', { exact: true })).toBeVisible();

  // 6. Amministrazione: azzera la protezione di Anna.
  const adminContext = await browser.newContext();
  const admin = await adminContext.newPage();
  await admin.goto('/admin');
  await admin.getByLabel('Token di amministrazione').fill(ADMIN_TOKEN);
  await admin.getByRole('button', { name: 'Entra' }).click();
  const card = admin.locator('.admin-group', { hasText: groupName });
  await card.getByRole('button', { name: 'Nomi protetti' }).click();
  const annaRow = card.locator('.admin-members .list__item', { hasText: 'Anna' });
  await expect(annaRow).toContainText('3 dispositivi');
  await expect(card.locator('.admin-members .list__item', { hasText: 'Bruno B.' })).toContainText('non protetto');
  await annaRow.getByRole('button', { name: 'Azzera la protezione di Anna' }).click();
  await admin.getByRole('dialog').getByRole('button', { name: 'Azzera la protezione' }).click();
  await expect(admin.getByText('Protezione di «Anna» azzerata.')).toBeVisible();
  await expect(annaRow).toContainText('non protetto');

  // 7. Il telefono, alla prossima richiesta, torna a "Chi sei?" con un messaggio chiaro e senza chiave.
  guard.allow(/403/);
  await page.goto('/saldi');
  await page.waitForURL('**/chi-sei');
  await expect(page.getByRole('alert')).toContainText('Il nome «Anna» non si può più usare da questo dispositivo');
  await expect(page.getByRole('button', { name: 'Anna' })).not.toContainText('protetto');
  const after = await saved(page);
  expect(after.memberId).toBeNull();
  expect(after.memberKeys).toBeUndefined();
  expect(await page.evaluate(() => localStorage.getItem('pandacount.groups'))).not.toContain(phoneKey);
  // Il nome è di nuovo libero: lo sceglie chiunque abbia il link, come prima della protezione.
  await tablet.goto('/chi-sei');
  await tablet.getByRole('button', { name: 'Anna' }).click();
  await tablet.waitForURL('**/movimenti');
  await expect(tablet.getByRole('link', { name: 'Sei Anna. Cambia' })).toBeVisible();
  // Nello storico resta il reset, fatto dall'amministrazione.
  await tablet.goto('/attivita');
  await expect(tablet.locator('.event', { hasText: 'ha azzerato la protezione del nome' })).toContainText('3 dispositivi rimossi');

  for (const c of [tabletContext, laptopContext, strangerContext, installedContext, adminContext]) await c.close();
});

test('rimuovendo il gruppo dal dispositivo si elimina anche la chiave; il gruppo archiviato resta leggibile con la chiave', async ({ page }) => {
  const groupName = `Nomi protetti archivio ${Date.now()}`;
  const group = await newGroup(groupName, ['Carla']);
  await enter(page, group.linkPath, 'Carla');
  await page.goto('/membri');
  await page.getByRole('button', { name: 'Proteggi il mio nome su questo dispositivo' }).click();
  await expect(page.getByRole('heading', { name: 'Nome protetto' })).toBeVisible();
  const before = await saved(page);
  const key = before.memberKeys![before.memberId!];
  expect(key).toMatch(KEY);

  // Gruppo archiviato dall'amministrazione: sola lettura, ma Carla usa ancora il suo nome con la chiave.
  const groups = (await (await fetch(`${BASE_URL}/api/admin/groups`, { headers: { Authorization: `Bearer ${ADMIN_TOKEN}` } })).json()) as { id: string; name: string }[];
  const id = groups.find((g) => g.name === groupName)!.id;
  const archived = await fetch(`${BASE_URL}/api/admin/groups/${id}`, {
    method: 'PUT',
    headers: { Authorization: `Bearer ${ADMIN_TOKEN}`, 'Content-Type': 'application/json' },
    body: JSON.stringify({ isArchived: true }),
  });
  expect(archived.ok).toBe(true);
  await page.goto('/membri');
  await expect(page.getByText('Gruppo archiviato')).toBeVisible();
  await expect(page.getByRole('link', { name: 'Sei Carla, nome protetto. Cambia' })).toBeVisible();
  await expect(page.getByText('Il gruppo è archiviato: la protezione resta com\'è.')).toBeVisible();
  await expect(page.getByRole('button', { name: 'Usa il mio nome su un altro dispositivo' })).toHaveCount(0);
  await expect(page.getByText('1 dispositivo', { exact: true })).toBeVisible();

  // Rimozione del gruppo dal dispositivo: token, chiave e dati offline spariscono insieme.
  await page.goto('/gruppo');
  await page.getByRole('button', { name: 'Rimuovi questo gruppo dal dispositivo' }).click();
  await page.getByRole('dialog').getByRole('button', { name: 'Rimuovi' }).click();
  await page.waitForURL(/\/$/);
  expect(await page.evaluate(() => localStorage.getItem('pandacount.groups'))).toBe('[]');
  expect(await page.evaluate(() => JSON.stringify(localStorage))).not.toContain(key);
});
