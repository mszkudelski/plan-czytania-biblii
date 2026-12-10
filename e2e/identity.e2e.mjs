import { test, expect } from './fixtures.mjs';
import { createPlan, inputPlan, saveProgress, readGroup, expectSaved, reading, tab, openSettings } from './helpers.mjs';

// Access links and legacy recovery codes grant access; keep them out of reports.
test.use({ screenshot: 'off' });
const credentialsKey = 'plan-czytania-biblii-credentials';
const browserCredentials = page => page.evaluate(key => JSON.parse(localStorage.getItem(key) ?? 'null'), credentialsKey);
const joinPath = session => '/#join=' + Buffer.from(JSON.stringify({
  groupId: session.group.id, inviteToken: session.credentials.inviteToken,
})).toString('base64url');

async function noPersonalCodeOptions(page) {
  await expect(page.getByText(/osobisty kod/i)).toHaveCount(0);
  await expect(page.getByRole('button', { name: /kod odzyskiwania|poprzedni kod|ukryj kod/i })).toHaveCount(0);
  await expect(page.getByLabel('Kod odzyskiwania', { exact: true })).toHaveCount(0);
  await expect(page.getByLabel('Twój kod odzyskiwania', { exact: true })).toHaveCount(0);
}
function personalCodeRequests(page) {
  const paths = [];
  page.on('request', request => {
    const path = new URL(request.url()).pathname;
    if (path.startsWith('/api/session/recovery-code')) paths.push(path);
  });
  return paths;
}
async function join(request, owner) {
  const response = await request.post(`/api/groups/${owner.group.id}/join`, {
    data: { name: 'Anna E2E', inviteToken: owner.credentials.inviteToken },
  });
  expect(response.status()).toBe(201);
  return response.json();
}
async function access(request, owner, memberId, credentials = owner.credentials) {
  const response = await request.post(`/api/groups/${owner.group.id}/members/${memberId}/access`, {
    data: credentials,
  });
  expect(response.status()).toBe(201);
  return response.json();
}

for (const source of ['custom', 'preset']) {
test(`creating a ${source} plan explains group recovery without personal-code options or requests`, async ({ page, request }) => {
  const codeRequests = personalCodeRequests(page);
  const plan = inputPlan('create-ui');
  await page.goto('/');
  await page.getByRole('button', { name: 'Utwórz plan', exact: true }).click();
  if (source === 'custom') {
  await page.getByRole('button', { name: 'Mam własny plan →', exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({
    name: 'e2e.csv', mimeType: 'text/csv', buffer: Buffer.from('Dzień;Stary Testament;Nowy Testament\nDzień 1;Rdz 1;Mt 1'),
  });
    await page.getByRole('button', { name: 'Dalej', exact: true }).click();
  } else {
    await expect(page.locator('input[type="file"]')).toHaveCount(0);
    await page.getByRole('button', { name: 'Wybierz plan', exact: true }).click();
  }
  await page.getByLabel('Twoje imię').fill(plan.ownerName);
  await page.getByText('Dostosuj plan', { exact: true }).click();
  await page.getByLabel('Nazwa planu', { exact: true }).fill(plan.name);
  await page.locator('form').getByRole('button', { name: 'Utwórz plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^E2E /, exact: false })).toBeVisible();
  const credentials = await browserCredentials(page);
  const session = { group: { id: credentials.groupId }, credentials };
  const group = await readGroup(request, session);
  expect(group.name).toBe(plan.name);
  expect(group.members).toHaveLength(1);
  expect(group.members[0].isAdmin).toBe(true);
  test.info().annotations.push({ type: 'test-plan', description: group.id });
  await openSettings(page, 'Osoby i uprawnienia');
  await expect(page.locator('.group-access-help')).toContainText('Jesteś jedynym administratorem');
  await openSettings(page, 'Dostęp i urządzenia', 'Jak odzyskać dostęp?');
  await expect(page.getByRole('region', { name: 'Odzyskiwanie dostępu', exact: true })).toContainText('Nadaj rolę administratora');
  await page.getByRole('button', { name: 'Wróć do dostępu i urządzeń', exact: true }).click();
  await page.getByRole('button', { name: 'Otwórz ten plan na innym urządzeniu', exact: true }).click();
  await expect(page.getByRole('button', { name: 'Utwórz kod połączenia', exact: true })).toBeEnabled();
  await noPersonalCodeOptions(page);
  await expect(page.locator('.access-hint')).toHaveCount(0);
  expect(codeRequests).toEqual([]);
});
}

for (const width of [1280, 390]) {
  test('joining a duplicate name creates a separate profile at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const owner = await createPlan(request, 'duplicate-ui-' + width);
    await saveProgress(request, owner, 's1');
    await page.goto(joinPath(owner));
    await expect(page.getByRole('heading', { name: 'Dołącz do planu', exact: true })).toBeVisible();
    await expect(page.locator('.setup-box')).toContainText(owner.group.name);
    await page.getByLabel('Twoje imię').fill('  tester   e2e  ');
    await expect(page.locator('.name-match-notice')).toContainText('Dołączenie utworzy osobny profil');
    await page.getByRole('button', { name: 'Dołącz jako nowa osoba', exact: true }).click();
    await expect(page.getByRole('heading', { name: /^E2E /, exact: false })).toBeVisible();
    const credentials = await browserCredentials(page);
    expect(credentials.memberId).not.toBe(owner.credentials.memberId);
    const member = { group: owner.group, credentials };
    const group = await readGroup(request, member);
    expect(group.members).toHaveLength(2);
    expect(group.members.find(person => person.id === credentials.memberId).isAdmin).toBe(false);
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'false');
    await reading(page, 'Rdz 1').click();
    await expectSaved(request, member, ['s0']);
    await expectSaved(request, owner, ['s1']);
    await tab(page, 'Grupa').click();
    await expect(page.locator('.member-row')).toHaveCount(2);
    await expect(page.locator('.member-row').filter({ hasText: 'Ty' })).toHaveCount(1);
    await expect(page.getByRole('button', { name: 'Zaproś', exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: /Zarządzaj profilem/ })).toHaveCount(0);
    await expect(page.locator('.group-access-help')).toHaveCount(0);
    await page.reload();
    expect((await browserCredentials(page)).memberId).toBe(credentials.memberId);
  });

  test('group recovery restores access after logout and survives reload at width ' + width, async ({ page, request }) => {
    const codeRequests = personalCodeRequests(page);
    await page.setViewportSize({ width, height: 900 });
    // page.request shares its real cookie with the browser; no injected session.
    const owner = await createPlan(page.request, 'recover-ui-' + width);
    const second = await join(request, owner);
    expect((await request.post(`/api/groups/${owner.group.id}/members/${second.credentials.memberId}/role`, {
      data: { ...owner.credentials, isAdmin: true },
    })).status()).toBe(200);
    const { code } = await access(request, owner, owner.credentials.memberId, second.credentials);
    await saveProgress(request, owner, 's0');
    await page.goto('/');
    await expect(page.getByRole('heading', { name: /^E2E /, exact: false })).toBeVisible();
    await openSettings(page, 'Dostęp i urządzenia', 'Jak odzyskać dostęp?');
    const panel = page.getByRole('region', { name: 'Odzyskiwanie dostępu', exact: true });
    await expect(panel).toContainText('Anna E2E');
    await noPersonalCodeOptions(page);
    expect(await page.evaluate(value => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(value), code)).toBe(false);
    expect(await panel.evaluate(element => {
      const box = element.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && document.documentElement.scrollWidth <= innerWidth;
    })).toBe(true);
    await page.getByRole('button', { name: 'Wróć do dostępu i urządzeń', exact: true }).click();
    await page.getByRole('button', { name: 'Wyloguj z tego planu', exact: true }).click();
    await expect(page.locator('.logout-confirm')).toContainText('Samo imię nie przywróci dostępu');
    await noPersonalCodeOptions(page);
    await page.locator('.logout-confirm').getByRole('button', { name: 'Anuluj', exact: true }).click();
    expect((await browserCredentials(page)).memberId).toBe(owner.credentials.memberId);
    await page.getByRole('button', { name: 'Wyloguj z tego planu', exact: true }).click();
    await page.getByRole('button', { name: 'Wyloguj z tego urządzenia', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Odzyskaj dostęp do mojego planu', exact: true })).toBeVisible();
    expect(await browserCredentials(page)).toBeNull();
    expect((await page.request.get('/api/session')).status()).toBe(401);
    await page.getByRole('button', { name: 'Odzyskaj dostęp do mojego planu', exact: true }).click();
    await noPersonalCodeOptions(page);
    await page.getByRole('button', { name: 'Mam link lub kod od administratora', exact: true }).click();
    await page.getByLabel('Link lub kod dostępu', { exact: true }).fill('ABCD');
    await expect(page.getByRole('button', { name: 'Przywróć mój dostęp', exact: true })).toBeDisabled();
    await page.getByLabel('Link lub kod dostępu', { exact: true }).fill('2'.repeat(32));
    await expect(page.getByRole('button', { name: 'Przywróć mój dostęp', exact: true })).toBeDisabled();
    await page.getByLabel('Link lub kod dostępu', { exact: true }).fill('2222-2222');
    await page.getByRole('button', { name: 'Przywróć mój dostęp', exact: true }).click();
    await expect(page.getByRole('alert')).toContainText('nieprawidłowy');
    await page.getByLabel('Link lub kod dostępu', { exact: true }).fill(code.toLowerCase().replaceAll('-', ' '));
    await page.getByRole('button', { name: 'Przywróć mój dostęp', exact: true }).click();
    await expect(page.getByRole('heading', { name: /^E2E /, exact: false })).toBeVisible();
    const recovered = await browserCredentials(page);
    expect(recovered.memberId).toBe(owner.credentials.memberId);
    expect(recovered.token === owner.credentials.token).toBe(false);
    expect((await readGroup(request, owner)).members).toHaveLength(2);
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(page.getByRole('heading', { name: /^E2E /, exact: false })).toBeVisible();
    expect((await browserCredentials(page)).token === recovered.token).toBe(true);
    await page.evaluate(() => localStorage.clear());
    await page.reload();
    await expect(page.getByRole('heading', { name: /^E2E /, exact: false })).toBeVisible();
    expect((await browserCredentials(page)).token === recovered.token).toBe(true);
    await reading(page, 'Mt 1').click();
    await expectSaved(request, owner, ['s0', 's1']);
    await openSettings(page, 'Dostęp i urządzenia', 'Jak odzyskać dostęp?');
    await expect(panel).toContainText('Anna E2E');
    await noPersonalCodeOptions(page);
    expect(codeRequests).toEqual([]);
  });
}

test('an invitation offers recovery and pairing without silently creating a profile', async ({ page, request }) => {
  const owner = await createPlan(request, 'invite-recover');
  const member = await join(request, owner);
  await saveProgress(request, member, 's0');
  const { code } = await access(request, owner, member.credentials.memberId);
  await page.goto(joinPath(owner));
  await page.getByRole('button', { name: 'Odzyskaj mój dostęp', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Odzyskaj mój dostęp', exact: true })).toBeVisible();
  await noPersonalCodeOptions(page);
  await page.getByRole('button', { name: 'Mam dostęp na innym urządzeniu', exact: true }).click();
  await expect(page.getByRole('heading', { name: 'Połącz inne urządzenie', exact: true })).toBeVisible();
  await page.getByRole('button', { name: 'Wróć do wyboru', exact: true }).click();
  await page.getByRole('button', { name: 'Odzyskaj mój dostęp', exact: true }).click();
  await page.getByRole('button', { name: 'Mam link lub kod od administratora', exact: true }).click();
  await page.getByLabel('Link lub kod dostępu', { exact: true }).fill(code);
  await page.getByRole('button', { name: 'Przywróć mój dostęp', exact: true }).click();
  await expect(page.getByRole('heading', { name: /^E2E /, exact: false })).toBeVisible();
  expect((await browserCredentials(page)).memberId).toBe(member.credentials.memberId);
  await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
  await expectSaved(request, member, ['s0']);
  expect((await readGroup(request, owner)).members).toHaveLength(2);
  expect(new URL(page.url()).hash).toBe('');
});

test('existing personal codes stay hidden across settings, reload and logout', async ({ page, request }) => {
  const codeRequests = personalCodeRequests(page);
  const owner = await createPlan(page.request, 'recovery-rotate-ui');
  const response = await request.post('/api/session/recovery-code', { data: owner.credentials });
  expect(response.status()).toBe(201);
  const { code } = await response.json();
  await page.goto('/');
  await openSettings(page, 'Dostęp i urządzenia', 'Jak odzyskać dostęp?');
  const panel = page.getByRole('region', { name: 'Odzyskiwanie dostępu', exact: true });
  await expect(panel).toContainText('Jesteś jedynym administratorem');
  await noPersonalCodeOptions(page);
  await tab(page, 'Czytaj').click();
  await tab(page, 'Ustawienia').click();
  await noPersonalCodeOptions(page);
  await page.reload();
  await tab(page, 'Ustawienia').click();
  await noPersonalCodeOptions(page);
  expect(await page.evaluate(value => JSON.stringify({ ...localStorage, ...sessionStorage }).includes(value), code)).toBe(false);
  await saveProgress(request, owner, 's0');
  await expectSaved(request, owner, ['s0']);
  await openSettings(page, 'Dostęp i urządzenia', 'Wyloguj z tego planu');
  await noPersonalCodeOptions(page);
  await page.getByRole('button', { name: 'Wyloguj z tego urządzenia', exact: true }).click();
  await page.getByRole('button', { name: 'Odzyskaj dostęp do mojego planu', exact: true }).click();
  await noPersonalCodeOptions(page);
  await expect(page.getByRole('button', { name: 'Mam link lub kod od administratora', exact: true })).toBeVisible();
  expect(codeRequests).toEqual([]);
  // Hiding the UI must not invalidate legacy data or existing device tokens.
  expect((await request.post('/api/session/recovery-code/redeem', { data: { code } })).status()).toBe(201);
  await expectSaved(request, owner, ['s0']);
});

test('creation rejects invalid start and CSV dates without freezing the form', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: 'Utwórz plan', exact: true }).click();
  await page.getByRole('button', { name: 'Wybierz plan', exact: true }).click();
  await page.getByText('Dostosuj plan', { exact: true }).click();
  await page.getByLabel('Start', { exact: true }).fill('10000-01-01');
  await expect(page.getByRole('region', { name: 'Podsumowanie harmonogramu' })).toContainText('Sprawdź daty');
  await page.getByLabel('Start', { exact: true }).fill('2026-11-04');
  await page.getByRole('button', { name: 'Wróć', exact: true }).click();
  await page.getByRole('button', { name: 'Mam własny plan →', exact: true }).click();
  await page.locator('input[type="file"]').setInputFiles({ name: 'invalid.csv', mimeType: 'text/csv', buffer: Buffer.from('Data;Fragment\n2026-02-30;Rdz 1') });
  await expect(page.getByRole('region', { name: 'Podsumowanie harmonogramu' })).toContainText('Sprawdź daty');
  await expect(page.getByRole('button', { name: 'Dalej', exact: true })).toBeDisabled();
});

for (const width of [1280, 390]) {
  test('two-step setup keeps optional CSV instructions hidden and preserves input at width ' + width, async ({ page }) => {
    await page.setViewportSize({ width, height: 900 });
    await page.goto('/');
    await page.getByRole('button', { name: 'Utwórz plan', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Od czego chcesz zacząć?' })).toBeFocused();
    await expect(page.getByLabel('Twoje imię')).toHaveCount(0);
    await page.getByRole('button', { name: 'Mam własny plan →', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Dalej', exact: true })).toBeDisabled();
    await expect(page.getByLabel('Prompt do przygotowania planu')).toBeHidden();
    await page.getByText('Jak przygotować plan?', { exact: true }).click();
    await page.getByLabel('Prompt do przygotowania planu').fill('Przygotuj 30 czytań Jana.');
    await page.getByRole('button', { name: 'Kopiuj prompt', exact: true }).click();
    await expect(page.getByRole('status')).toContainText(/Skopiowano|skopiuj go ręcznie/);
    await page.locator('input[type="file"]').setInputFiles({ name: 'e2e.csv', mimeType: 'text/csv', buffer: Buffer.from('Dzień;Fragment\n1;J 1\n2;J 2') });
    await page.getByRole('button', { name: 'Dalej', exact: true }).click();
    await expect(page.getByRole('heading', { name: 'Zacznij czytać' })).toBeFocused();
    await expect(page.getByLabel('Nazwa planu', { exact: true })).toBeHidden();
    await page.getByLabel('Twoje imię').fill('Tester E2E');
    await page.getByRole('button', { name: 'Wróć', exact: true }).click();
    await page.getByRole('button', { name: 'Dalej', exact: true }).click();
    await expect(page.getByLabel('Twoje imię')).toHaveValue('Tester E2E');
    await expect(page.getByRole('region', { name: 'Podsumowanie harmonogramu' })).toContainText('2 czytań');
    await page.getByText('Dostosuj plan', { exact: true }).click();
    await page.getByLabel('Start', { exact: true }).fill('');
    await expect(page.getByRole('button', { name: 'Utwórz plan', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Wróć', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Dalej', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Dalej', exact: true }).click();
    await page.getByText('Dostosuj plan', { exact: true }).click();
    await page.getByLabel('Start', { exact: true }).fill('2026-11-11');
    await page.getByRole('button', { name: 'Wybierz dni', exact: true }).click();
    const selectedDays = page.locator('.simple-days button.active');
    while (await selectedDays.count()) await selectedDays.first().click();
    await expect(page.locator('.simple-days button.active')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Utwórz plan', exact: true })).toBeDisabled();
    await page.getByRole('button', { name: 'Wróć', exact: true }).click();
    await expect(page.getByRole('button', { name: 'Dalej', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Dalej', exact: true }).click();
    await page.getByText('Dostosuj plan', { exact: true }).click();
    await page.getByRole('button', { name: 'Codziennie', exact: true }).click();
    await expect(page.getByLabel('Twoje imię')).toHaveValue('Tester E2E');
    await expect(page.getByRole('button', { name: 'Utwórz plan', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Wróć', exact: true }).click();
    await page.locator('input[type="file"]').setInputFiles({ name: 'dated.csv', mimeType: 'text/csv', buffer: Buffer.from('Data;Fragment\n2026-11-11;J 1\n2026-11-18;J 2') });
    await page.getByRole('button', { name: 'Dalej', exact: true }).click();
    const summary = page.getByRole('region', { name: 'Podsumowanie harmonogramu' });
    await expect(summary).toContainText('Harmonogram z datami z pliku CSV');
    await expect(summary).not.toContainText('Codziennie');
  });
}

for (const width of [320, 1100]) {
  test(`joins and switches between plans with independent progress at ${width}px`, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 750 });
    const first = await createPlan(request, 'multi-first');
    const second = await createPlan(request, 'multi-second');
    const heading = session => page.getByRole('heading', { name: session.group.name, exact: true });
    const picker = page.getByRole('dialog', { name: 'Moje plany' });
    async function openPicker() {
      const trigger = page.getByRole('button', { name: 'Moje plany', exact: true });
      await expect(trigger).toHaveCount(0);
      await tab(page, 'Ustawienia').click();
      await trigger.click();
      await expect(picker).toBeVisible();
    }

    await page.goto(joinPath(first));
    await page.getByLabel('Twoje imię', { exact: true }).fill('Anna E2E');
    await page.getByRole('button', { name: 'Dołącz jako nowa osoba' }).click();
    await expect(heading(first)).toBeVisible();
    await expect(page.getByRole('button', { name: first.group.name, exact: true })).toHaveCount(0);
    const firstMember = { group: first.group, credentials: await browserCredentials(page) };
    await reading(page, 'Rdz 1').click();
    await expectSaved(request, firstMember, ['s0']);

    await openPicker();
    await expect(picker.locator('[aria-current=true]')).toContainText(first.group.name);
    await picker.getByRole('button', { name: 'Dołącz do kolejnego planu' }).click();
    await page.getByLabel('Link zaproszenia').fill(new URL(joinPath(second), process.env.E2E_BASE_URL).href);
    await page.getByRole('button', { name: 'Otwórz zaproszenie' }).click();
    await expect(page.getByLabel('Twoje imię', { exact: true })).toHaveValue('Anna E2E');
    await page.getByRole('button', { name: 'Wróć do planu' }).click();
    await expect(heading(first)).toBeVisible();

    await page.goto(joinPath(second));
    await expect(page.getByLabel('Twoje imię', { exact: true })).toHaveValue('Anna E2E');
    await page.getByRole('button', { name: 'Dołącz jako nowa osoba' }).click();
    await expect(heading(second)).toBeVisible();
    const secondMember = { group: second.group, credentials: await browserCredentials(page) };
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'false');
    await reading(page, 'Mt 1').click();
    await expectSaved(request, secondMember, ['s1']);

    await page.reload();
    await expect(heading(second)).toBeVisible();
    await openPicker();
    await expect(picker.locator('[aria-current=true]')).toContainText(second.group.name);
    expect(await picker.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await picker.getByRole('button', { name: 'Zamknij', exact: true }).click();
    const activePlan = page.locator('.settings-current-plan');
    const settingsOptions = activePlan.getByRole('list', { name: 'Inne plany' });
    await activePlan.getByRole('button', { name: second.group.name, exact: true }).click();
    await expect(settingsOptions).toBeVisible();
    expect(await settingsOptions.evaluate(element => {
      const box = element.getBoundingClientRect();
      return box.left >= 0 && box.right <= innerWidth && element.scrollWidth <= element.clientWidth;
    })).toBe(true);
    await settingsOptions.getByRole('button', { name: first.group.name, exact: true }).click();
    await expect(activePlan.getByRole('button', { name: first.group.name, exact: true })).toBeVisible();
    await expect(page.getByRole('heading', { name: 'Ustawienia', exact: true })).toBeFocused();
    expect((await browserCredentials(page)).memberId).toBe(firstMember.credentials.memberId);
    await page.getByRole('button', { name: 'Moje plany', exact: true }).click();
    await picker.getByRole('button', { name: second.group.name, exact: true }).click();
    await expect(activePlan.getByRole('button', { name: second.group.name, exact: true })).toBeVisible();
    expect((await browserCredentials(page)).memberId).toBe(secondMember.credentials.memberId);
    await tab(page, 'Czytaj').click();
    const switcher = heading(second).getByRole('button', { name: second.group.name, exact: true });
    const options = page.getByRole('list', { name: 'Inne plany' });
    await switcher.click();
    await expect(options).toBeVisible();
    expect(await options.evaluate(element => element.scrollWidth <= element.clientWidth)).toBe(true);
    await page.keyboard.press('Escape');
    await expect(options).toBeHidden();
    await expect(switcher).toBeFocused();
    await switcher.click();
    await options.getByRole('button', { name: first.group.name, exact: true }).click();
    await expect(heading(first)).toBeVisible();
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'false');

    await page.goto(joinPath(second));
    await page.getByRole('button', { name: 'Otwórz plan', exact: true }).click();
    await expect(heading(second)).toBeVisible();
    expect((await readGroup(request, second)).members).toHaveLength(2);
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'true');

    await page.goto('/?' + new URLSearchParams({ reading: first.group.id, day: 'd0' }));
    await expect(heading(first)).toBeVisible();
    await openSettings(page, 'Dostęp i urządzenia', 'Wyloguj z tego planu');
    await page.getByRole('button', { name: 'Wyloguj z tego urządzenia', exact: true }).click();
    await expect(heading(second)).toBeVisible();
    await openPicker();
    await expect(picker.getByText(first.group.name, { exact: true })).toHaveCount(0);
  });
}

test('creates a plan while keeping the previous plan and its progress', async ({ page, request }) => {
  const first = await createPlan(request, 'before-create');
  await page.goto(joinPath(first));
  await page.getByLabel('Twoje imię', { exact: true }).fill('Anna E2E');
  await page.getByRole('button', { name: 'Dołącz jako nowa osoba' }).click();
  const firstHeading = page.getByRole('heading', { name: first.group.name, exact: true });
  await expect(firstHeading).toBeVisible();
  const firstMember = { group: first.group, credentials: await browserCredentials(page) };
  await reading(page, 'Rdz 1').click();
  await expectSaved(request, firstMember, ['s0']);

  const picker = page.getByRole('dialog', { name: 'Moje plany' });
  async function openCreator() {
    await tab(page, 'Ustawienia').click();
    await page.getByRole('button', { name: 'Moje plany', exact: true }).click();
    await picker.getByRole('button', { name: 'Utwórz plan', exact: true }).click();
  }
  await openCreator();
  await page.getByRole('button', { name: 'Wróć do planu', exact: true }).click();
  await expect(firstHeading).toBeVisible();
  await openCreator();
  await page.getByRole('button', { name: 'Wybierz plan', exact: true }).click();
  await expect(page.getByLabel('Twoje imię', { exact: true })).toHaveValue('Anna E2E');
  const second = inputPlan('created-from-my-plans');
  await page.getByText('Dostosuj plan', { exact: true }).click();
  await page.getByLabel('Nazwa planu', { exact: true }).fill(second.name);
  await page.locator('form').getByRole('button', { name: 'Utwórz plan', exact: true }).click();
  await expect(page.getByRole('heading', { name: second.name, exact: true })).toBeVisible();
  const credentials = await browserCredentials(page);
  test.info().annotations.push({ type: 'test-plan', description: credentials.groupId });
  const created = await readGroup(request, { group: { id: credentials.groupId } });
  expect(created.members).toHaveLength(1);
  expect(created.members[0]).toMatchObject({ name: 'Anna E2E', isAdmin: true });

  await tab(page, 'Ustawienia').click();
  await page.getByRole('button', { name: 'Moje plany', exact: true }).click();
  await expect(picker.locator('[aria-current=true]')).toContainText(second.name);
  await picker.getByRole('button', { name: first.group.name, exact: true }).click();
  await expect(page.locator('.settings-current-plan')).toContainText(first.group.name);
  await tab(page, 'Czytaj').click();
  await expect(firstHeading).toBeVisible();
  await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
});
