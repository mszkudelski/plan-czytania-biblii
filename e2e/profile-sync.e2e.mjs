import { test, expect } from './fixtures.mjs';
import { createPlan, expectSaved, openPlan, reading, saveProgress, tab, openSettings } from './helpers.mjs';

test.use({ screenshot: 'off' });

function joinPath(session) {
  return '/#join=' + Buffer.from(JSON.stringify({
    groupId: session.group.id, inviteToken: session.credentials.inviteToken,
  })).toString('base64url');
}

async function joinThroughInvitation(page, session, name) {
  await page.goto(joinPath(session));
  await page.getByLabel('Twoje imię', { exact: true }).fill(name);
  await page.getByRole('button', { name: 'Dołącz jako nowa osoba', exact: true }).click();
  await expect(page.getByRole('heading', { name: session.group.name, exact: true })).toBeVisible();
  const credentials = await page.evaluate(() => JSON.parse(localStorage.getItem('plan-czytania-biblii-credentials')));
  return { group: session.group, credentials };
}

async function openPicker(page) {
  await tab(page, 'Ustawienia').click();
  await page.getByRole('button', { name: 'Moje plany', exact: true }).click();
  return page.getByRole('dialog', { name: 'Moje plany' });
}

async function openSync(page) {
  await openSettings(page, 'Dostęp i urządzenia', 'Synchronizuj wszystkie moje plany');
  await expect(page.getByRole('heading', { name: 'Synchronizacja planów', exact: true })).toBeVisible();
}

test('pairs existing device profiles, resolves a conflicting member and synchronizes new plans in both directions', async ({ browser, page, request }) => {
  const first = await createPlan(request, 'sync-shared');
  const phoneOnly = await createPlan(request, 'sync-phone');
  const added = await createPlan(request, 'sync-after-pairing');
  await saveProgress(request, first, 's0');
  await openPlan(page, first);

  const mobile = await browser.newContext({ baseURL: process.env.E2E_BASE_URL, viewport: { width: 390, height: 780 }, isMobile: true, hasTouch: true });
  try {
    const phone = await mobile.newPage();
    const previous = await joinThroughInvitation(phone, first, 'E2E Profil z telefonu');
    await saveProgress(request, previous, 's1');
    await joinThroughInvitation(phone, phoneOnly, 'E2E Profil z telefonu');

    await openSync(page);
    await page.getByRole('button', { name: 'Pokaż kod połączenia profilu', exact: true }).click();
    const token = page.locator('.transfer-result strong');
    await expect(token).toHaveText(/^[2-9A-HJ-NP-Z]{4}(-[2-9A-HJ-NP-Z]{4}){3}$/);
    const code = await token.textContent();

    await openSync(phone);
    await phone.getByRole('button', { name: 'Mam kod z innego urządzenia', exact: true }).click();
    await phone.getByLabel('Kod połączenia profilu', { exact: true }).fill(code);
    await phone.getByRole('button', { name: 'Sprawdź kod', exact: true }).click();
    const confirm = phone.getByRole('button', { name: 'Połącz profil', exact: true });
    await expect(confirm).toBeDisabled();
    await phone.getByRole('radio', { name: /z połączonego profilu/ }).check();
    await confirm.click();
    await expect(phone.locator('.settings-current-plan')).toContainText(phoneOnly.group.name);
    await tab(phone, 'Czytaj').click();
    await expect(phone.getByRole('heading', { name: phoneOnly.group.name, exact: true })).toBeVisible();

    const phonePicker = await openPicker(phone);
    await phonePicker.getByRole('button', { name: first.group.name, exact: true }).click();
    await expect(phone.locator('.settings-current-plan')).toContainText(first.group.name);
    await tab(phone, 'Czytaj').click();
    await expect(phone.getByRole('heading', { name: first.group.name, exact: true })).toBeVisible();
    await expect(reading(phone, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(reading(phone, 'Mt 1')).toHaveAttribute('aria-pressed', 'false');
    await expectSaved(request, previous, ['s1']);

    await page.getByRole('button', { name: 'Zamknij', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Dostęp i urządzenia', exact: true })).toBeVisible();
    const desktopPicker = await openPicker(page);
    await expect(desktopPicker.getByRole('button', { name: phoneOnly.group.name, exact: true })).toBeVisible();
    await desktopPicker.getByRole('button', { name: 'Zamknij', exact: true }).click();
    await joinThroughInvitation(page, added, 'E2E Profil z komputera');

    await phone.reload();
    await expect(phone.getByRole('heading', { name: first.group.name, exact: true })).toBeVisible();
    const updated = await openPicker(phone);
    await expect(updated.getByRole('button', { name: added.group.name, exact: true })).toBeVisible({ timeout: 30000 });
    await expect(updated.getByRole('button', { name: phoneOnly.group.name, exact: true })).toBeVisible();
    await test.info().attach('mobile-synced-reading-plans', { body: await phone.screenshot(), contentType: 'image/png' });
  } finally {
    await mobile.close();
  }
});
