import { test, expect } from './fixtures.mjs';
import { createECDH, randomBytes } from 'node:crypto';
import { createPlan, openPlan, tab, readGroup, reading, expectSaved, saveProgress, recoveryKey, openSettings } from './helpers.mjs';

// Headless shell always reports Notification.permission as denied. Use the
// full Chromium browser so these regressions exercise native permission states.
test.use({ channel: 'chromium' });

for (const width of [1280, 390]) {
  test(`notification destination opens its original completed day on an existing or fresh page (${width}px)`, async ({ page, request, context }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await createPlan(request, 'notification-reading-destination');
    await saveProgress(request, session, 's4');
    await openPlan(page, session);
    await tab(page, 'Ustawienia').click();
    const destination = '/?reading=' + session.group.id + '&day=d3';
    await page.goto(destination);
    await expect(reading(page, 'Rdz 5')).toBeVisible();
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('datetime', session.group.planDays[3].date);
    await expect(page.getByRole('region', { name: 'Powiadomienia o czytaniu' })).toHaveCount(0);
    await expect(reading(page, 'Rdz 5')).toHaveClass(/checked/);
    await page.reload();
    await expect(reading(page, 'Rdz 5')).toBeVisible();
    // A fresh page has no injected credentials: restore the real server session cookie.
    const fresh = await context.newPage();
    await fresh.goto(destination);
    await expect(reading(fresh, 'Rdz 5')).toBeVisible();
    await expect(fresh.locator('.reading-card-head time')).toHaveAttribute('datetime', session.group.planDays[3].date);
    await expectSaved(request, session, ['s4']);
    await page.getByRole('button', { name: 'Wróć do swojego miejsca', exact: true }).click();
    await expect(reading(page, 'Rdz 1')).toBeVisible();
    await fresh.close();
  });
}

test('notification opens the original plan day while catch-up remains enabled', async ({ page, request }) => {
  const session = await createPlan(request, 'notification-reading-catchup');
  await openPlan(page, session, { [recoveryKey(session)]: new Date().toISOString().slice(0, 10) });
  await page.goto('/?reading=' + session.group.id + '&day=d3');
  await expect(reading(page, 'Rdz 5')).toBeVisible();
  await expect(page.locator('.reading-card-head time')).toHaveAttribute('datetime', session.group.planDays[3].date);
  expect(await page.evaluate(key => localStorage.getItem(key), recoveryKey(session))).toBeTruthy();
  await page.getByRole('button', { name: 'Wróć do swojego miejsca', exact: true }).click();
  await expect(reading(page, 'Rdz 1')).toBeVisible();
  expect((await readGroup(request, session)).progress[session.credentials.memberId]).toEqual({});
});

test('unknown days or another group in a notification cannot change the current plan', async ({ page, request }) => {
  const session = await createPlan(request, 'notification-reading-invalid');
  await openPlan(page, session);
  for (const destination of ['/?reading=another-group&day=d3', '/?reading=' + session.group.id + '&day=missing']) {
    await page.goto(destination);
    await expect(page.getByRole('heading', { name: session.group.name, exact: true })).toBeVisible();
    await expect(reading(page, 'Rdz 1')).toBeVisible();
  }
});

async function setNotificationPermission(page, setting) {
  const cdp = await page.context().newCDPSession(page);
  const { targetInfo } = await cdp.send('Target.getTargetInfo');
  await cdp.send('Browser.setPermission', {
    permission: { name: 'notifications' }, setting,
    origin: new URL(process.env.E2E_BASE_URL).origin,
    browserContextId: targetInfo.browserContextId,
  });
  // Keep the session attached for the scenario: detaching restores permissions.
  // Playwright closes it with the isolated browser context at the end of the test.
}

function testSubscription() {
  const curve = createECDH('prime256v1');
  curve.generateKeys();
  // Synthetic subscription persisted by the real API, excluded from production cron.
  // Tests never send to this endpoint.
  return { endpoint: 'https://fcm.googleapis.com/fcm/send/e2e-' + crypto.randomUUID(),
    keys: { p256dh: curve.getPublicKey().toString('base64url'), auth: randomBytes(16).toString('base64url') } };
}
const path = session => '/api/groups/' + session.group.id + '/notifications';
const body = (session, deviceId, action, extra = {}) => ({ ...session.credentials, deviceId, action, ...extra });
const settings = { enabled: true, time: '19:35', timeZone: 'Europe/Warsaw' };

test('notifications persist personal settings and reject invalid inputs without exposing subscriptions', async ({ request }) => {
  const session = await createPlan(request, 'notifications-api');
  const deviceId = crypto.randomUUID();
  const subscription = testSubscription();
  const configuration = await request.get('/api/notifications/config');
  expect(configuration.status()).toBe(200);
  const config = await configuration.json();
  expect(config.publicKey).toMatch(/^[A-Za-z0-9_-]{87}$/);
  expect(config.scheduled).toBe(false);
  expect((await request.post(path(session), { data: { ...body(session, deviceId, 'save'), token: 'invalid', settings, subscription } })).status()).toBe(401);
  expect((await request.post(path(session), { data: { ...body(session, deviceId, 'test'), token: 'invalid' } })).status()).toBe(401);
  for (const invalid of [
    { settings: { ...settings, time: '24:00' }, subscription },
    { settings: { ...settings, timeZone: 'invalid' }, subscription },
    { settings, subscription: { ...subscription, endpoint: 'https://127.0.0.1/internal' } },
    { settings, subscription: { ...subscription, keys: { p256dh: 'bad', auth: 'bad' } } },
  ]) expect((await request.post(path(session), { data: body(session, deviceId, 'save', invalid) })).status()).toBe(400);
  try {
    const saved = await request.post(path(session), { data: body(session, deviceId, 'save', { settings, subscription }) });
    expect(saved.status()).toBe(200);
    expect(await saved.json()).toEqual(settings);
    expect(await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).toEqual(settings);
    const automatic = { ...settings, time: '08:10' };
    const updated = await request.post(path(session), { data: body(session, deviceId, 'save', { settings: automatic }) });
    expect(updated.status()).toBe(200); expect(await updated.json()).toEqual(automatic);
    expect((await request.post(path(session), { data: body(session, crypto.randomUUID(), 'save', { settings: automatic }) })).status()).toBe(400);
    expect((await request.post(path(session), { data: body(session, deviceId, 'save', { settings, subscription: null }) })).status()).toBe(400);
    expect((await request.post(path(session), { data: body(session, deviceId, 'save', { settings, subscription }) })).status()).toBe(200);
    expect(await (await request.post(path(session), { data: body(session, crypto.randomUUID(), 'read') })).json()).toBeNull();
    const joined = await request.post('/api/groups/' + session.group.id + '/join', {
      data: { name: 'Notification Guest E2E', inviteToken: session.credentials.inviteToken },
    });
    expect(joined.status()).toBe(201);
    const guest = await joined.json();
    expect(await (await request.post(path(session), { data: body(guest, deviceId, 'read') })).json()).toBeNull();
    expect((await request.post(path(session), { data: body(guest, deviceId, 'test') })).status()).toBe(409);
    await request.post(path(session), { data: body(guest, deviceId, 'disable') });
    expect(await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).toEqual(settings);
    const changed = { ...settings, time: '06:10' };
    expect((await request.post(path(session), { data: body(session, deviceId, 'save', { settings: changed, subscription }) })).status()).toBe(200);
    expect(await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).toEqual(changed);
    const group = await readGroup(request, session);
    expect(JSON.stringify(group)).not.toContain(subscription.endpoint);
    expect(group.progress[session.credentials.memberId]).toEqual({});
  } finally {
    expect((await request.post(path(session), { data: body(session, deviceId, 'disable') })).status()).toBe(200);
  }
  expect(await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).toBeNull();
  expect((await request.post(path(session), { data: body(session, deviceId, 'test') })).status()).toBe(409);
});

test('notification settings reload the saved hour and disable through the deployed API', async ({ page, request }) => {
  await setNotificationPermission(page, 'granted');
  const session = await createPlan(request, 'notifications-browser');
  const deviceId = crypto.randomUUID();
  await page.addInitScript(id => localStorage.setItem('reading-notification-device', id), deviceId);
  await page.addInitScript(() => {
    window.permissionRequests = 0;
    const original = Notification.requestPermission.bind(Notification);
    Notification.requestPermission = (...args) => { window.permissionRequests++; return original(...args); };
  });
  expect((await request.post(path(session), { data: body(session, deviceId, 'save', { settings, subscription: testSubscription() }) })).status()).toBe(200);
  try {
    await openPlan(page, session);
    await openSettings(page, 'Przypomnienia');
    const panel = page.getByRole('region', { name: 'Powiadomienia o czytaniu' });
    await expect(panel.getByLabel('Godzina przypomnienia')).toHaveValue('19:35');
    await expect(panel).toContainText('Europe/Warsaw');
    await expect(panel).toContainText('włączone na tym urządzeniu');
    await expect(panel).toContainText('Wersja testowa');
    await expect(panel.getByLabel('Godzina przypomnienia')).toBeHidden();
    await panel.getByText('Zmień godzinę', { exact: true }).click();
    await expect(panel.getByRole('button', { name: 'Zapisz godzinę', exact: true })).toHaveCount(0);
    let release, entered;
    const gate = new Promise(resolve => { release = resolve; });
    const started = new Promise(resolve => { entered = resolve; });
    await page.route('**' + path(session), async route => {
      if (route.request().postDataJSON().action === 'save') { entered(); await gate; }
      await route.continue();
    }, { times: 1 });
    try {
      await panel.getByLabel('Godzina przypomnienia').fill('06:10'); await started;
      await panel.getByLabel('Godzina przypomnienia').fill('07:45');
      await expect(panel.getByLabel('Godzina przypomnienia')).toHaveValue('07:45');
      await expect(panel.getByRole('status')).toHaveText('Zapisywanie godziny…');
    } finally { release(); }
    await expect(panel.getByRole('status')).toHaveText('Zapisano godzinę 07:45.');
    expect(await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).toEqual({ ...settings, time: '07:45' });
    expect(await page.evaluate(() => window.permissionRequests)).toBe(0);
    await test.info().attach('notification-hour-autosave', { body: await panel.screenshot(), contentType: 'image/png' });
    await page.clock.runFor(5100); await expect(panel.locator('.notification-feedback')).toHaveCount(0);
    await page.route('**' + path(session), async route => {
      const data = route.request().postDataJSON();
      await route.continue({ postData: JSON.stringify({ ...data, token: 'invalid' }) });
    }, { times: 1 });
    await panel.getByLabel('Godzina przypomnienia').fill('09:15');
    await expect(panel.getByRole('alert')).toBeVisible();
    await expect(panel.locator('.notification-feedback')).toHaveCount(0);
    expect((await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).time).toBe('07:45');
    await panel.getByRole('button', { name: 'Ponów zapis', exact: true }).click();
    await expect(panel.getByRole('status')).toHaveText('Zapisano godzinę 09:15.');
    await expect(panel.getByRole('button', { name: 'Wyślij powiadomienie testowe' })).toBeHidden();
    if (process.env.E2E_PRODUCTION === '1') {
      await expect(panel.getByText('Narzędzia testowe', { exact: true })).toHaveCount(0);
      await expect(panel.getByRole('button', { name: 'Wyślij powiadomienie testowe' })).toHaveCount(0);
    } else {
      await panel.getByText('Narzędzia testowe', { exact: true }).click();
      await expect(panel.getByRole('button', { name: 'Wyślij powiadomienie testowe' })).toBeVisible();
    }
    await page.reload();
    await tab(page, 'Ustawienia').click();
    const reminderRow = page.getByRole('button', { name: 'Przypomnienia', exact: true });
    await expect(reminderRow).toContainText('09:15');
    await reminderRow.click();
    await expect(panel.getByLabel('Godzina przypomnienia')).toHaveValue('09:15');
    await panel.getByRole('button', { name: 'Wyłącz przypomnienia', exact: true }).click();
    await expect(panel.getByRole('status')).toContainText('wyłączone');
    expect(await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).toBeNull();
    await page.reload();
    await openSettings(page, 'Przypomnienia');
    await expect(panel.getByRole('heading', { name: 'O której przypomnieć Ci o czytaniu?' })).toBeVisible();
    await expect(panel.getByLabel('Godzina przypomnienia')).toBeVisible();
  } finally { await request.post(path(session), { data: body(session, deviceId, 'disable') }); }
});

test('blocked notification permission is explained without changing settings', async ({ page, request }) => {
  const session = await createPlan(request, 'notifications-denied');
  await setNotificationPermission(page, 'denied');
  await openPlan(page, session);
  await expect.poll(() => page.evaluate(() => Notification.permission)).toBe('denied');
  await openSettings(page, 'Przypomnienia');
  const panel = page.getByRole('region', { name: 'Powiadomienia o czytaniu' });
  await expect(panel).toContainText('Powiadomienia są zablokowane');
  await expect(panel).toContainText('ikonę ustawień strony');
  await expect(panel.getByRole('button', { name: 'Włącz przypomnienia', exact: true })).toHaveCount(0);
  await expect(panel.getByLabel('Godzina przypomnienia')).toHaveCount(0);
  await expect(panel.getByRole('button', { name: 'Wyślij powiadomienie testowe' })).toHaveCount(0);
  await setNotificationPermission(page, 'granted');
  await expect.poll(() => page.evaluate(() => Notification.permission)).toBe('granted');
  await panel.getByRole('button', { name: 'Sprawdź zgodę ponownie' }).click();
  await expect(panel.getByRole('button', { name: 'Włącz przypomnienia', exact: true })).toBeEnabled();
  await expect(panel).not.toContainText('Powiadomienia są zablokowane');
});

test('logout disables only this device reminder', async ({ page, request }) => {
  const session = await createPlan(request, 'notifications-logout');
  const deviceId = crypto.randomUUID();
  const otherDevice = crypto.randomUUID();
  await page.addInitScript(id => localStorage.setItem('reading-notification-device', id), deviceId);
  for (const id of [deviceId, otherDevice]) {
    expect((await request.post(path(session), { data: body(session, id, 'save', { settings, subscription: testSubscription() }) })).status()).toBe(200);
  }
  try {
    await openPlan(page, session);
    await openSettings(page, 'Dostęp i urządzenia', 'Wyloguj z tego planu');
    await page.getByRole('button', { name: 'Wyloguj z tego urządzenia', exact: true }).click();
    await expect.poll(() => page.evaluate(() => localStorage.getItem('plan-czytania-biblii-credentials'))).toBeNull();
    expect(await (await request.post(path(session), { data: body(session, deviceId, 'read') })).json()).toBeNull();
    expect(await (await request.post(path(session), { data: body(session, otherDevice, 'read') })).json()).toEqual(settings);
  } finally {
    for (const id of [deviceId, otherDevice]) await request.post(path(session), { data: body(session, id, 'disable') });
  }
});

test('mobile iOS explains installation and keeps the notification panel within the viewport', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'Mozilla/5.0 (iPhone; CPU iPhone OS 17_0 like Mac OS X) AppleWebKit/605.1.15 Version/17.0 Mobile Safari/604.1' });
  });
  const session = await createPlan(request, 'notifications-ios');
  await request.post('/api/groups/' + session.group.id + '/recovery-prompt', { data: { ...session.credentials, action: 'never' } });
  await openPlan(page, session);
  await expect(page.locator('.install-app-card')).toBeHidden();
  await reading(page, 'Rdz 1').click();
  await reading(page, 'Mt 1').click();
  await expectSaved(request, session, ['s0', 's1']);
  await expect(page.locator('.install-app-card')).toBeVisible();
  await openSettings(page, 'Przypomnienia');
  await expect(page.locator('.install-app-card')).toBeHidden();
  const panel = page.getByRole('region', { name: 'Powiadomienia o czytaniu' });
  await expect(panel).toContainText('Chcesz włączyć powiadomienia?');
  await expect(panel.locator('.notification-install-steps')).toBeHidden();
  await expect(panel).not.toContainText('Wersja testowa');
  await expect(panel.getByRole('heading')).toHaveCount(1);
  await panel.getByText('Jak zainstalować aplikację?', { exact: true }).click();
  await expect(panel.locator('.notification-install-steps')).toBeVisible();
  await expect(panel).toContainText('Udostępnij');
  await expect(panel).toContainText('Otwórz jako aplikację webową');
  await expect(panel).toContainText('otwórz ikonę');
  await expect(panel.getByRole('button', { name: 'Włącz przypomnienia', exact: true })).toHaveCount(0);
  await expect(panel.getByLabel('Godzina przypomnienia')).toHaveCount(0);
  await panel.getByText('Po instalacji nie widzę swojego planu', { exact: true }).click();
  await expect(panel).toContainText('Dostęp i urządzenia → Otwórz ten plan na innym urządzeniu');
  const size = await page.evaluate(() => ({ width: document.documentElement.scrollWidth, viewport: innerWidth }));
  expect(size.width).toBeLessThanOrEqual(size.viewport);
});


test('desktop setup presents the next action without requiring installation', async ({ page, request }) => {
  await setNotificationPermission(page, 'prompt');
  const session = await createPlan(request, 'notifications-desktop-guide');
  await openPlan(page, session);
  await openSettings(page, 'Przypomnienia');
  const panel = page.getByRole('region', { name: 'Powiadomienia o czytaniu' });
  await expect(panel.getByRole('heading', { name: 'O której przypomnieć Ci o czytaniu?' })).toBeVisible();
  await expect(panel.getByRole('heading')).toHaveCount(1);
  await expect(panel).not.toContainText('zainstalować');
  await expect(panel.getByLabel('Godzina przypomnienia')).toHaveValue('08:00');
  await expect(panel).toContainText('Po kliknięciu przycisku');
  await expect(panel.getByRole('button', { name: 'Włącz przypomnienia', exact: true })).toBeEnabled();
  await expect(panel.getByRole('button', { name: 'Wyślij powiadomienie testowe' })).toHaveCount(0);
});

test('installed iOS app advances directly to the time and consent step', async ({ page, request }) => {
  await setNotificationPermission(page, 'prompt');
  await page.setViewportSize({ width: 390, height: 844 });
  await page.addInitScript(() => {
    Object.defineProperty(navigator, 'userAgent', { value: 'iPhone AppleWebKit Safari' });
    Object.defineProperty(navigator, 'standalone', { value: true });
  });
  const session = await createPlan(request, 'notifications-ios-installed');
  await openPlan(page, session);
  await openSettings(page, 'Przypomnienia');
  const panel = page.getByRole('region', { name: 'Powiadomienia o czytaniu' });
  await expect(panel.getByRole('heading', { name: 'O której przypomnieć Ci o czytaniu?' })).toBeVisible();
  await expect(panel.getByLabel('Godzina przypomnienia')).toBeVisible();
  await expect(panel.getByRole('button', { name: 'Włącz przypomnienia', exact: true })).toBeEnabled();
  await expect(panel.locator('.notification-install-steps')).toHaveCount(0);
});

test('unsupported browser explains the next action without a dead enable button', async ({ page, request }) => {
  await page.addInitScript(() => { delete window.PushManager; });
  const session = await createPlan(request, 'notifications-unsupported');
  await openPlan(page, session);
  await openSettings(page, 'Przypomnienia');
  const panel = page.getByRole('region', { name: 'Powiadomienia o czytaniu' });
  await expect(panel).toContainText('Ta przeglądarka nie obsługuje powiadomień');
  await expect(panel).toContainText('Otwórz plan w aktualnej wersji');
  await expect(panel.getByRole('button', { name: 'Włącz przypomnienia', exact: true })).toHaveCount(0);
});
