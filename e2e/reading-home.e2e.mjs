import { test, expect } from './fixtures.mjs';
import { enableRecovery, recoveryKey, TODAY, expectWeek, createPlan, inputPlan, NOW, openPlan, saveProgress, readGroup, expectSaved, reading, extraReading, browseReading, tab } from './helpers.mjs';

const date = offset => new Date(NOW.getTime() + offset * 86400000).toISOString().slice(0, 10);
const restHint = 'Dziś dzień wolny w planie. Możesz czytać dalej we własnym tempie.';
async function timeline(request, suffix, offsets, startOffset = offsets[0], weekly = false) {
  const plan = inputPlan(suffix);
  plan.startDate = date(startOffset);
  if (weekly) plan.frequency = { kind: 'custom', days: [1, 3, 5] };
  plan.planDays = offsets.map((offset, index) => ({
    id: `t${index}`, index, date: date(offset), title: `Dzień ${index + 1}`,
    segments: [
      { id: `t${index}a`, label: `Rdz ${index + 1}`, section: 'Stary Testament' },
      { id: `t${index}b`, label: `Mt ${index + 1}`, section: 'Nowy Testament' },
    ],
  }));
  const response = await request.post('/api/groups', { data: plan });
  expect(response.status()).toBe(201);
  const session = await response.json();
  expect(session.group.name).toMatch(/^E2E /);
  test.info().annotations.push({ type: 'test-plan', description: session.group.id });
  return session;
}
async function fitsViewport(page) {
  expect(await page.evaluate(() => document.documentElement.scrollWidth <= innerWidth)).toBe(true);
}

for (const width of [1280, 390]) {
  for (const recovery of [false, true]) {
    test(`Plan rows open exact scheduled readings and restore scroll/focus (${width}, recovery: ${recovery})`, async ({ page, request }) => {
      await page.setViewportSize({ width, height: 900 });
      const session = await timeline(request, `plan-navigation-${width}-${recovery}`,
        Array.from({ length: 28 }, (_, index) => index - 6));
      await saveProgress(request, session, 't0a'); await saveProgress(request, session, 't0b');
      await openPlan(page, session);
      if (recovery) await enableRecovery(page);
      const home = await page.locator('.reading-focus').innerText();
      const storage = await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)
        .filter(([key]) => key.startsWith('reading-home:') || key.startsWith('reading-recovery:'))));
      let progressWrites = 0;
      page.on('request', request => { if (request.method() === 'POST' && request.url().endsWith('/progress')) progressWrites++; });
      for (const [index, activation] of [[0, 'click'], [3, 'Enter'], [24, 'Space'], [24, 'Enter']]) {
        await tab(page, 'Plan').click();
        const row = page.locator(`.plan-day-row[data-day-id="t${index}"]`);
        await row.scrollIntoViewIfNeeded(); await row.focus();
        const top = await page.evaluate(() => scrollY);
        if (index === 24) expect(top).toBeGreaterThan(100);
        if (activation === 'click') await row.click(); else await row.press(activation);
        const card = page.getByRole('region', { name: 'Wybrane czytanie', exact: true });
        await expect(card).toBeFocused();
        await expect(card.locator('time')).toHaveAttribute('datetime', date(index - 6));
        await expect(reading(page, `Rdz ${index + 1}`)).toBeVisible();
        await expect(reading(page, `Mt ${index + 1}`)).toBeVisible();
        await expect(reading(page, `Rdz ${index + 1}`)).toHaveAttribute('aria-pressed', index === 0 ? 'true' : 'false');
        await expect(extraReading(page)).toHaveCount(0);
        expect(await page.evaluate(() => scrollY)).toBe(0);
        await tab(page, 'Plan').click();
        await expect(row).toBeFocused();
        await expect.poll(() => page.evaluate(() => scrollY)).toBe(top);
        if (index === 24 && activation === 'Space') {
          await test.info().attach(`plan-row-focus-${width}-${recovery}`, {
            body: await page.screenshot(), contentType: 'image/png',
          });
        }
      }
      await tab(page, 'Czytaj').click();
      await test.info().attach(`plan-selected-reading-${width}-${recovery}`, {
        body: await page.screenshot(), contentType: 'image/png',
      });
      await page.getByRole('button', { name: 'Wróć do swojego miejsca', exact: true }).click();
      await expect(page.locator('.reading-focus')).toHaveText(home, { useInnerText: true });
      expect(await page.evaluate(() => Object.fromEntries(Object.entries(localStorage)
        .filter(([key]) => key.startsWith('reading-home:') || key.startsWith('reading-recovery:'))))).toEqual(storage);
      expect(progressWrites).toBe(0);
      await expectSaved(request, session, ['t0a', 't0b']);
      expect((await readGroup(request, session)).planDays).toEqual(session.group.planDays);
      await page.reload();
      await expect(page.locator('.reading-focus')).toHaveText(home, { useInnerText: true });
      await fitsViewport(page);
    });
  }

  test('return arrows point to the personal position and never write progress at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await createPlan(request, 'home-return-' + width);
    for (const id of ['s0', 's1', 's2']) await saveProgress(request, session, id);
    await openPlan(page, session);
    const jump = page.getByRole('button', { name: 'Wróć do swojego miejsca', exact: true });
    const nav = page.getByRole('navigation', { name: 'Przeglądaj czytania', exact: true });
    await expect(reading(page, 'Rdz 4')).toBeVisible();
    await expect(jump).toHaveCount(0);
    await browseReading(page, 4);
    await expect(jump).toBeVisible();
    const style = await jump.evaluate(button => {
      const computed = getComputedStyle(button), box = button.getBoundingClientRect();
      return { background: computed.backgroundColor, border: computed.borderTopWidth, width: box.width, height: box.height };
    });
    expect(style.background).toBe('rgba(0, 0, 0, 0)');
    expect(style.border).toBe('0px');
    expect(style.width).toBeGreaterThanOrEqual(44);
    expect(style.height).toBeGreaterThanOrEqual(44);
    await expect(jump.locator('svg path')).toHaveAttribute('d', 'm11 17-5-5 5-5m7 10-5-5 5-5');
    await jump.click();
    await expect(nav).toHaveAttribute('data-selected-index', '2');
    await expect(jump).toHaveCount(0);
    await browseReading(page, 0);
    await expect(jump.locator('svg path')).toHaveAttribute('d', 'm6 17 5-5-5-5m7 10 5-5-5-5');
    await jump.click();
    await expect(reading(page, 'Rdz 4')).toBeVisible();
    await expect(jump).toHaveCount(0);
    await expectSaved(request, session, ['s0', 's1', 's2']);
    await fitsViewport(page);
  });

  test('overdue status takes precedence over future completed days at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const monday = -((NOW.getUTCDay() + 6) % 7);
    const session = await timeline(request, 'home-week-' + width,
      [monday - 7, monday - 5, monday - 3, monday, monday + 2, monday + 4, monday + 7, monday + 9], monday - 7, true);
    const saved = [];
    const initialDebt = 3 + [monday, monday + 2, monday + 4].filter(offset => offset < 0).length;
    await openPlan(page, session);
    await expect(page.getByTestId('reading-balance')).toContainText('Zaległość');
    await expect(page.getByTestId('overdue-readings')).toHaveText(String(initialDebt));
    await expectWeek(page, '0 z 3 czytań');
    for (let i = 3; i <= 5; i++) {
      await browseReading(page, i);
      await reading(page, 'Rdz ' + (i + 1)).click();
      await expectWeek(page, (i - 3) + ' z 3 czytań');
      await reading(page, 'Mt ' + (i + 1)).click();
      saved.push('t' + i + 'a', 't' + i + 'b');
      await expectSaved(request, session, saved);
      await expectWeek(page, (i - 2) + ' z 3 czytań');
    }
    await tab(page, 'Plan').click();
    await expect(page.getByRole('region', { name: 'Postęp tygodnia', exact: true })).toContainText('Tydzień ukończony');
    await tab(page, 'Czytaj').click();
    await expect(page.getByTestId('reading-balance')).toContainText('Zaległość');
    await expect(page.getByTestId('overdue-readings')).toHaveText('3');
    await browseReading(page, 6);
    await reading(page, 'Rdz 7').click();
    await expect(page.getByTestId('reading-balance')).toContainText('Zaległość');
    await expect(page.getByTestId('overdue-readings')).toHaveText('3');
    await reading(page, 'Mt 7').click();
    saved.push('t6a', 't6b');
    await expectSaved(request, session, saved);
    await expect(page.getByTestId('ahead-readings')).toHaveCount(0);
    await expect(page.getByTestId('reading-balance')).toContainText('Zaległość');
    await expect(page.getByTestId('reading-balance')).not.toContainText('Do przodu');
    await expect(page.getByTestId('overdue-readings')).toHaveText('3');
    await expectWeek(page, '3 z 3 czytań');
    await page.reload();
    await expect(page.getByTestId('ahead-readings')).toHaveCount(0);
    await expect(page.getByTestId('reading-balance')).toContainText('Zaległość');
    await expect(page.getByTestId('reading-balance')).not.toContainText('Do przodu');
    await expect(page.getByTestId('overdue-readings')).toHaveText('3');
    await expectWeek(page, '3 z 3 czytań');
    expect((await readGroup(request, session)).planDays).toEqual(session.group.planDays);
    await page.clock.setSystemTime(new Date(NOW.getTime() + (7 + monday) * 86400000));
    await page.reload();
    await expect(page.getByTestId('reading-balance')).toContainText('Zaległość');
    await expect(page.getByTestId('overdue-readings')).toHaveText('3');
    await expectWeek(page, '1 z 2 czytań');
    await fitsViewport(page);
  });

  test('Sunday debt and today agree between reading and group at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const monday = -((NOW.getUTCDay() + 6) % 7);
    const session = await timeline(request, 'home-balance-consistency-' + width,
      [monday - 3, monday, monday + 2, monday + 4, monday + 7], monday - 3, true);
    for (const id of ['t0a', 't0b', 't1a', 't1b']) await saveProgress(request, session, id);
    await openPlan(page, session);
    await page.clock.setSystemTime(new Date(NOW.getTime() + (monday + 6) * 86400000));
    await page.reload();
    await expect(page.getByTestId('overdue-readings')).toHaveText('2');
    await tab(page, 'Grupa').click();
    await expect(page.locator('.member-row .member-actions > b')).toHaveText('2 dni zaległości');
    await tab(page, 'Czytaj').click();
    // A future completion cannot hide either of the two missing readings.
    for (const id of ['t4a', 't4b']) await saveProgress(request, session, id);
    await page.reload();
    await expect(page.getByTestId('overdue-readings')).toHaveText('2');
    await expect(page.getByTestId('ahead-readings')).toHaveCount(0);
    await tab(page, 'Grupa').click();
    await expect(page.locator('.member-row .member-actions > b')).toHaveText('2 dni zaległości');
    // Undo that completion: Monday's unfinished work is not overdue on Monday.
    for (const id of ['t4a', 't4b']) await saveProgress(request, session, id, false);
    await page.clock.setSystemTime(new Date(NOW.getTime() + (monday + 7) * 86400000));
    await page.reload();
    await tab(page, 'Grupa').click();
    await expect(page.locator('.member-row .member-actions > b')).toHaveText('2 dni zaległości');
    await tab(page, 'Czytaj').click();
    await expect(page.getByTestId('overdue-readings')).toHaveText('2');
    await page.clock.setSystemTime(new Date(NOW.getTime() + (monday + 8) * 86400000));
    await page.reload();
    await expect(page.getByTestId('overdue-readings')).toHaveText('3');
    await tab(page, 'Grupa').click();
    await expect(page.locator('.member-row .member-actions > b')).toHaveText('3 dni zaległości');
    await fitsViewport(page);
    await tab(page, 'Czytaj').click();
    await expect(page.locator('.reading-rest-hint')).toContainText('Minął ostatni termin');
    await expect(page.getByText(restHint, { exact: true })).toHaveCount(0);
    await expect(reading(page, 'Rdz 3')).toBeEnabled();
    await expectSaved(request, session, ['t0a', 't0b', 't1a', 't1b']);
    expect((await readGroup(request, session)).planDays).toEqual(session.group.planDays);
    await fitsViewport(page);
  });

  test('reading stays stable while checking and reopens at the first unread day at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await createPlan(request, 'home-portion-' + width);
    await openPlan(page, session);
    await expect(page.getByRole('heading', { name: session.group.name, exact: true })).toBeVisible();
    await expect(page.locator('.reading-context, .day-strip, .reading-overview')).toHaveCount(0);
    await expect(page.getByLabel('Postęp wybranego czytania', { exact: true })).toHaveText('0/2');
    expect(await page.evaluate(() => document.querySelector('.reading-summary').getBoundingClientRect().top < document.querySelector('.reading-focus').getBoundingClientRect().top)).toBe(true);
    await fitsViewport(page);
    await reading(page, 'Rdz 1').click();
    await expect(page.getByLabel('Postęp wybranego czytania', { exact: true })).toHaveText('1/2');
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['s0', 's1']);
    await expect(page.locator('.reading-finished')).toContainText('Przeczytane');
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.getByRole('button', { name: 'Następne', exact: true })).toBeVisible();
    await page.reload();
    await expect(reading(page, 'Rdz 2')).toHaveAttribute('aria-pressed', 'false');
    await page.getByRole('button', { name: 'Poprzednie', exact: true }).click();
    await expect(page.locator('.reading-finished')).toHaveText('Przeczytane');
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Następne', exact: true }).click();
    await expect(reading(page, 'Rdz 2')).toHaveAttribute('aria-pressed', 'false');
    await expectSaved(request, session, ['s0', 's1']);
    await fitsViewport(page);
  });

  test('finishing overdue reading updates the week, survives reload and reverses on uncheck at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const monday = -((NOW.getUTCDay() + 6) % 7);
    const session = await timeline(request, 'home-overdue-week-' + width, [monday - 7, monday, monday + 2, monday + 4], monday - 7, true);
    await openPlan(page, session);
    const day = page.locator('.reading-date[data-day-id="t0"]');
    await expect(day).toHaveAttribute('data-complete', 'false');
    await reading(page, 'Rdz 1').click();
    await expectSaved(request, session, ['t0a']);
    await expect(day).toHaveAttribute('data-complete', 'false');
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['t0a', 't0b']);
    await expect(day).toHaveAttribute('data-complete', 'true');
    await expectWeek(page, '1 z 3 czytań');
    await page.reload();
    await expect(day).toHaveAttribute('data-complete', 'true');
    await day.click();
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['t0a']);
    await expect(day).toHaveAttribute('data-complete', 'false');
    await expectWeek(page, '0 z 3 czytań');
    await fitsViewport(page);
  });

  test('past debt, calendar today and reading ahead stay separate at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-summary-' + width, [-1, 0, 1]);
    for (const id of ['t0a', 't1a', 't2a', 't2b']) await saveProgress(request, session, id);
    await openPlan(page, session);
    await expect(page.getByTestId('overdue-readings')).toHaveText('1');
    await expect(page.getByTestId('reading-balance')).toContainText('1dzień');
    await expect(page.getByTestId('ahead-readings')).toHaveCount(0);
    await expect(page.getByTestId('reading-balance')).not.toContainText('Do przodu');
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'false');
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['t0a', 't0b', 't1a', 't2a', 't2b']);
    await expect(page.getByTestId('overdue-readings')).toHaveCount(0);
    await expect(page.getByTestId('reading-balance')).toContainText('Do przodu');
    await expect(page.getByTestId('ahead-readings')).toHaveText('1');
    await expect(page.getByTestId('reading-balance')).toContainText('1dzień');
    await tab(page, 'Plan').click();
    await expect(page.getByRole('progressbar', { name: 'Postęp całego planu', exact: true })).toHaveAttribute('aria-valuenow', '83.5');
    await tab(page, 'Czytaj').click();
    await expectSaved(request, session, ['t0a', 't0b', 't1a', 't2a', 't2b']);
    await fitsViewport(page);
  });

  test('a future plan shows editable reading immediately at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-before-start-' + width, [8, 9], 0);
    await openPlan(page, session);
    await expect(page.getByRole('heading', { name: 'Plan jeszcze się nie rozpoczął', exact: true })).toBeVisible();
    await expect(page.locator('.reading-state time')).toHaveAttribute('datetime', date(8));
    await expect(page.getByTestId('reading-balance')).toHaveText('Przed startem');
    await expectWeek(page, 'Brak zaplanowanych czytań');
    await tab(page, 'Grupa').click();
    await expect(page.locator('.member-actions > b')).toHaveText('Przed startem');
    await fitsViewport(page);
    await tab(page, 'Czytaj').click();
    await expect(page.getByText(restHint, { exact: true })).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Zobacz pierwsze czytanie', exact: true })).toHaveCount(0);
    await expect(reading(page, 'Rdz 1')).toBeEnabled();
    await expect(page.getByRole('button', { name: 'Zaznacz czytanie z wyprzedzeniem', exact: true })).toHaveCount(0);
    await expectSaved(request, session, []);
    await reading(page, 'Rdz 1').click();
    await expectSaved(request, session, ['t0a']);
    await page.reload();
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(reading(page, 'Rdz 1')).toBeEnabled();
    await reading(page, 'Rdz 1').click();
    await expectSaved(request, session, []);
    await fitsViewport(page);
  });

  test('a rest day offers upcoming reading without assigning it to today at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-rest-' + width, [-2, 2]);
    await saveProgress(request, session, 't0a');
    await saveProgress(request, session, 't0b');
    await openPlan(page, session);
    await expect(page.getByTestId('reading-balance')).toHaveText('Na bieżąco');
    await expect(page.locator('.simple-day > .reading-rest-hint')).toHaveText(restHint);
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(2));
    await expect(reading(page, 'Rdz 2')).toBeEnabled();
    await expectSaved(request, session, ['t0a', 't0b']);
    await expect(page.getByRole('button', { name: 'Czytaj naprzód', exact: true })).toHaveCount(0);
    await reading(page, 'Rdz 2').click();
    await expectSaved(request, session, ['t0a', 't0b', 't1a']);
    await page.reload();
    await expect(reading(page, 'Rdz 2')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.simple-day > .reading-rest-hint')).toHaveText(restHint);
    expect((await readGroup(request, session)).planDays).toEqual(session.group.planDays);
    await fitsViewport(page);
  });

  test('a rest-day hint keeps the earlier unread day open without a separate backlog screen at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-rest-unread-' + width, [-2, 2]);
    await openPlan(page, session);
    await expect(page.locator('.simple-day > .reading-rest-hint')).toHaveText(restHint);
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-2));
    await expect(reading(page, 'Rdz 1')).toBeEnabled();
    await expect(reading(page, 'Rdz 2')).toHaveCount(0);
    await expectSaved(request, session, []);
    await reading(page, 'Rdz 1').click();
    await expectSaved(request, session, ['t0a']);
    await page.reload();
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(page.locator('.simple-day > .reading-rest-hint')).toHaveText(restHint);
    await fitsViewport(page);
  });

  test('a finished standard plan is clear and still allows browsing completed days at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-finished-' + width, [-2, -1, 0]);
    const ids = session.group.planDays.flatMap(day => day.segments).map(segment => segment.id);
    for (const id of ids) await saveProgress(request, session, id);
    await openPlan(page, session);
    await expect(page.getByRole('heading', { name: 'Plan ukończony', exact: true })).toBeVisible();
    await expect(page.getByText(restHint, { exact: true })).toHaveCount(0);
    await expect(page.getByTestId('reading-balance')).toHaveText('Na bieżąco');
    await tab(page, 'Grupa').click();
    await expect(page.locator('.member-actions > b')).toHaveText('Plan ukończony');
    await fitsViewport(page);
    await tab(page, 'Plan').click();
    await expect(page.getByRole('progressbar', { name: 'Postęp całego planu', exact: true })).toHaveAttribute('aria-valuenow', '100');
    await tab(page, 'Czytaj').click();
    await expect(page.getByRole('button', { name: 'Nadrabianie', exact: true })).toHaveCount(0);
    await page.getByRole('button', { name: 'Poprzednie', exact: true }).click();
    await expect(reading(page, 'Rdz 2')).toHaveAttribute('aria-pressed', 'true');
    await expectSaved(request, session, ids);
    await fitsViewport(page);
  });

  test('catch-up turns itself off after debt is cleared even when the member is far ahead at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-catchup-reconcile-' + width, [-2, -1, 0, 1, 2, 3, 4, 5, 6]);
    const future = Array.from({ length: 6 }, (_, index) => [`t${index + 3}a`, `t${index + 3}b`]).flat();
    for (const id of ['t0a', 't0b', 't1a', ...future]) await saveProgress(request, session, id);
    // This simulates the first launch after upgrading a legacy browser.
    await openPlan(page, session, {
      [recoveryKey(session)]: TODAY,
      [recoveryKey(session) + ':chapters']: JSON.stringify({ t1b: 1 }),
    });
    await expectSaved(request, session, ['t0a', 't0b', 't1a', 't1b', ...future]);
    await expect(page.getByTestId('overdue-readings')).toHaveCount(0);
    await expect(page.getByTestId('reading-balance')).toContainText('Do przodu');
    await expect(page.getByTestId('ahead-readings')).toHaveText('6');
    await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toHaveCount(0);
    expect(await page.evaluate(({ groupId, memberId }) =>
      localStorage.getItem(`reading-recovery:${groupId}:${memberId}`),
    { groupId: session.group.id, memberId: session.credentials.memberId })).toBeNull();
    await fitsViewport(page);
  });

  test('catch-up finishes only after the whole daily portion, without replacing the card at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-catchup-frozen-extra-' + width, [-1, 0, 1, 2]);
    // Resume an existing recovery session below the four-day activation threshold.
    await openPlan(page, session, { [recoveryKey(session)]: TODAY });
    await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toBeVisible();
    await expect(extraReading(page)).toContainText('Rdz 2');
    const initialCard = await page.locator('.reading-focus').boundingBox();
    await reading(page, 'Rdz 1').click();
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['t0a', 't0b']);
    const key = 'reading-recovery:' + session.group.id + ':' + session.credentials.memberId;
    await expect(page.getByTestId('reading-balance')).toHaveText('Dokończ dzisiejszą porcję');
    expect(Math.abs((await page.locator('.reading-focus').boundingBox()).y - initialCard.y)).toBeLessThanOrEqual(1);
    await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toBeVisible();
    await page.reload();
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(extraReading(page)).toHaveAttribute('aria-pressed', 'false');
    await extraReading(page).click();
    await expectSaved(request, session, ['t0a', 't0b', 't1a']);
    await expect.poll(() => page.evaluate(key => localStorage.getItem(key), key)).toBeNull();
    await expect(page.getByTestId('reading-balance')).toHaveText('Na bieżąco');
    expect(Math.abs((await page.locator('.reading-focus').boundingBox()).y - initialCard.y)).toBeLessThanOrEqual(1);
    await expect(page.locator('.reading-recovery-link')).toHaveCount(0);
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(extraReading(page)).toContainText('Rdz 2');
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['t0a', 't1a']);
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toBeVisible();
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['t0a', 't0b', 't1a']);
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'true');
    await page.reload();
    await expect(page.locator('.reading-recovery-link')).toHaveCount(0);
    await expect(extraReading(page)).toHaveCount(0);
    await expect(reading(page, 'Rdz 2')).toHaveAttribute('aria-pressed', 'true');
    await expect(reading(page, 'Mt 2')).toHaveAttribute('aria-pressed', 'false');
    await expectSaved(request, session, ['t0a', 't0b', 't1a']);
    expect((await readGroup(request, session)).planDays).toEqual(session.group.planDays);
    await fitsViewport(page);
  });

  test('catch-up re-dates the first unread day to today and only navigates forward at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-catchup-forward-' + width, [-4, -3, -2, -1, 0]);
    for (const id of ['t0a', 't0b', 't1a', 't1b']) await saveProgress(request, session, id);
    // Resume an existing recovery session below the four-day activation threshold.
    await openPlan(page, session, { [recoveryKey(session)]: TODAY });
    await expect(page.getByTestId('recovery-remaining-readings')).toHaveText('2');
    await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toBeVisible();
    await expect(page.getByTestId('reading-balance')).toHaveText('Do nadrobienia2dni');
    await expect(page.getByTestId('overdue-readings')).toHaveCount(0);
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(0));
    await expect(reading(page, 'Rdz 3')).toBeVisible();
    await expect(reading(page, 'Mt 3')).toBeVisible();
    await expect(extraReading(page)).toContainText('Rdz 4');
    await expect(page.locator('.reading-date[data-day-id="t0"]')).toBeVisible();
    await expect(page.locator('.reading-date[data-day-id="t1"]')).toBeVisible();
    await expect(page.locator('.reading-date[data-day-id="t2"], .reading-date[data-day-id="t3"]')).toHaveCount(0);
    await expect(page.locator('.reading-date[data-day-id^="recovery:"]')).not.toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Poprzednie', exact: true })).toBeEnabled();
    await page.getByRole('button', { name: 'Poprzednie', exact: true }).click();
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-3));
    await expect(reading(page, 'Rdz 2')).toHaveAttribute('aria-pressed', 'true');
    const historyCount = await page.locator('.reading-navigation').getAttribute('data-reading-count');
    await reading(page, 'Mt 2').click();
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-3));
    await expect(reading(page, 'Mt 2')).toHaveAttribute('aria-pressed', 'false');
    await expectSaved(request, session, ['t0a', 't0b', 't1a']);
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-3));
    await expect(page.locator('.reading-navigation')).toHaveAttribute('data-reading-count', historyCount);
    await reading(page, 'Mt 2').click();
    await expectSaved(request, session, ['t0a', 't0b', 't1a', 't1b']);
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-3));
    await page.getByRole('button', { name: 'Wróć do swojego miejsca', exact: true }).click();
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(0));
    await page.getByRole('button', { name: 'Następne', exact: true }).click();
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(1));
    await expectSaved(request, session, ['t0a', 't0b', 't1a', 't1b']);
    await fitsViewport(page);
  });

  test('the final catch-up check stays in recovery until saved and survives backend rejection at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await timeline(request, 'home-catchup-last-save-' + width, [-1, 0, 1]);
    await saveProgress(request, session, 't0a');
    // Resume an existing recovery session below the four-day activation threshold.
    await openPlan(page, session, { [recoveryKey(session)]: TODAY });
    await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toBeVisible();
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['t0a', 't0b']);
    const percent = await page.getByRole('progressbar', { name: 'Postęp całego planu', exact: true }).getAttribute('aria-valuenow');
    const cardBeforeSave = await page.locator('.reading-focus').boundingBox();
    let release;
    const gate = new Promise(resolve => { release = resolve; });
    await page.route('**/api/groups/' + session.group.id + '/progress', async route => {
      await gate;
      await route.continue({ postData: JSON.stringify({ ...route.request().postDataJSON(), token: 'E2E invalid token' }) });
    }, { times: 1 });
    try {
      await extraReading(page).click();
      await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toBeVisible();
      await expect(page.getByTestId('reading-balance')).toHaveText('Zapisuję dzień…');
      await expect(extraReading(page)).toHaveAttribute('aria-busy', 'true');
      await expect(extraReading(page)).toHaveAttribute('aria-pressed', 'false');
      await expect(extraReading(page).getByRole('status', { name: 'Zapisywanie dnia' })).toBeVisible();
      expect(Math.abs((await page.locator('.reading-focus').boundingBox()).y - cardBeforeSave.y)).toBeLessThanOrEqual(1);
      await expect(page.getByRole('button', { name: 'Następne', exact: true })).toBeDisabled();
      await expect(page.getByRole('progressbar', { name: 'Postęp całego planu', exact: true })).toHaveAttribute('aria-valuenow', percent);
      await expectSaved(request, session, ['t0a', 't0b']);
    } finally { release(); }
    await expect(page.getByRole('alert')).toContainText('Nie udało się zapisać');
    await expect(extraReading(page)).toHaveAttribute('aria-pressed', 'false');
    await expect(page.getByRole('button', { name: 'Wyłącz nadrabianie', exact: true })).toBeVisible();
    await extraReading(page).click();
    await expectSaved(request, session, ['t0a', 't0b', 't1a']);
    await expect(page.locator('.reading-recovery-link')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.reading-recovery-link')).toHaveCount(0);
  });

  test('completed catch-up rows are not duplicated as adjacent history days at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await createPlan(request, 'home-catchup-history-duplicate-' + width);
    await openPlan(page, session);
    await enableRecovery(page);
    await expect(page.getByTestId('reading-balance')).toContainText('Do nadrobienia');
    await reading(page, 'Rdz 1').click();
    await reading(page, 'Mt 1').click();
    await expectSaved(request, session, ['s0', 's1']);
    await expect(page.locator('.reading-date[data-day-id="d0"]')).toHaveCount(0);
    await expect(page.getByRole('button', { name: 'Poprzednie', exact: true })).toBeDisabled();
    await extraReading(page).click();
    await expectSaved(request, session, ['s0', 's1', 's2']);
    await expect(page.locator('.reading-date[data-day-id="d0"], .reading-date[data-day-id="d1"]')).toHaveCount(0);
    await page.reload();
    await expect(page.locator('.reading-date[data-day-id="d0"], .reading-date[data-day-id="d1"]')).toHaveCount(0);
    await expect(reading(page, 'Rdz 4')).toBeVisible();
    await page.getByRole('button', { name: 'Poprzednie', exact: true }).click();
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await page.getByRole('button', { name: 'Wróć do swojego miejsca', exact: true }).click();
    await expect(reading(page, 'Rdz 4')).toBeVisible();
    await expect(reading(page, 'Rdz 1')).toHaveCount(0);
    await expectSaved(request, session, ['s0', 's1', 's2']);
    await fitsViewport(page);
  });

  test('catch-up shows one brief example and future reading is immediately editable at width ' + width, async ({ page, request }) => {
    await page.setViewportSize({ width, height: 900 });
    const session = await createPlan(request, 'home-catchup-preview-' + width);
    await openPlan(page, session);
    await page.getByRole('button', { name: 'Nadrabianie', exact: true }).click();
    const panel = page.getByRole('dialog', { name: 'Chcesz włączyć nadrabianie?', exact: true });
    await expect(panel).toContainText('Do zwykłego czytania dodamy jeden rozdział dziennie.');
    await expect(panel.locator('.recovery-example')).toHaveCount(1);
    await expect(panel.locator('.recovery-example-reading strong')).toHaveText('+ Rdz 2');
    await expectSaved(request, session, []);
    await panel.getByRole('button', { name: 'Włącz', exact: true }).click();
    await expect(extraReading(page)).toContainText('Rdz 2');
    await page.getByRole('button', { name: 'Następne', exact: true }).click();
    await expect(reading(page, 'Rdz 4')).toBeEnabled();
    await expect(extraReading(page)).toBeDisabled();
    await expectSaved(request, session, []);
    await reading(page, 'Rdz 4').click();
    await expectSaved(request, session, ['s3']);
    expect((await readGroup(request, session)).planDays).toEqual(session.group.planDays);
    await expect(page.getByRole('button', { name: 'Wróć do podglądu', exact: true })).toHaveCount(0);
    await expect(reading(page, 'Rdz 4')).toBeEnabled();
    await expect(reading(page, 'Rdz 4')).toHaveAttribute('aria-pressed', 'true');
    await fitsViewport(page);
  });
}

for (const width of [1280, 390]) {
  test('startup follows partial progress, another device and ahead-reading gaps without writing on open at width ' + width, async ({ page, request, browser }) => {
    await page.setViewportSize({ width, height: 900 });
    const input = inputPlan('startup-unread-' + width);
    input.startDate = date(-7);
    input.planDays = [-7, -6, 1, 2].map((offset, index) => ({ id: 'u' + index, index, date: date(offset), title: 'Czytanie', segments: [
      { id: 'u' + index + 'a', label: index === 0 ? 'Rdz 1–3' : 'Rdz ' + (index + 3), section: 'ST' },
      { id: 'u' + index + 'b', label: 'Mt ' + (index + 1), section: 'NT' },
    ] }));
    const created = await request.post('/api/groups', { data: input }); expect(created.status()).toBe(201);
    const session = await created.json(); test.info().annotations.push({ type: 'test-plan', description: session.group.id });
    const marked = await request.post(`/api/groups/${session.group.id}/progress`, { data: { ...session.credentials, segmentId: 'u0a', indices: [0], completed: true } });
    expect(marked.status()).toBe(200);
    for (const id of ['u0b', 'u2a', 'u2b']) await saveProgress(request, session, id);
    const beforeOpen = await readGroup(request, session);
    let writes = 0;
    page.on('request', r => { if (r.method() === 'POST' && new URL(r.url()).pathname.endsWith('/progress')) writes++; });
    await openPlan(page, session, { [`reading-home:${session.group.id}:${session.credentials.memberId}:${TODAY}`]: 'u2' });
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-7));
    await expect(reading(page, 'Rdz 1')).toHaveAttribute('aria-pressed', 'true');
    await expect(reading(page, 'Rdz 2')).toHaveAttribute('aria-pressed', 'false');
    await expect(reading(page, 'Mt 1')).toHaveAttribute('aria-pressed', 'true');
    expect(writes).toBe(0);
    expect((await readGroup(request, session)).chapterProgress).toEqual(beforeOpen.chapterProgress);
    await reading(page, 'Rdz 2').click();
    await expect.poll(async () => (await readGroup(request, session)).chapterProgress[session.credentials.memberId].u0a).toEqual([0,1]);
    await reading(page, 'Rdz 3').click();
    await expectSaved(request, session, ['u0a', 'u0b', 'u2a', 'u2b']);
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-7));
    await expect(page.locator('.reading-finished')).toBeVisible();
    const beforeReload = writes;
    await page.reload();
    await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-6));
    expect(writes).toBe(beforeReload);
    const other = await browser.newContext({ baseURL: process.env.E2E_BASE_URL, viewport: { width, height: 900 }, timezoneId: 'UTC', serviceWorkers: 'block' });
    try {
      const second = await other.newPage(); await openPlan(second, session);
      await expect(second.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-6));
      await reading(page, 'Rdz 4').click(); await reading(page, 'Mt 2').click();
      await expectSaved(request, session, ['u0a','u0b','u1a','u1b','u2a','u2b']);
      await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-6));
      await second.reload();
      await expect(second.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(2));
      await second.getByRole('button', { name: 'Poprzednie', exact: true }).click();
      await expect(second.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(1));
      await second.getByRole('button', { name: 'Wróć do swojego miejsca', exact: true }).click();
      await expect(second.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(2));
      await reading(second, 'Rdz 6').click(); await reading(second, 'Mt 4').click();
      await expectSaved(request, session, input.planDays.flatMap(d => d.segments.map(s => s.id)));
      await second.reload();
      await expect(second.getByRole('heading', { name: 'Plan ukończony', exact: true })).toBeVisible();
      await second.goto('/?' + new URLSearchParams({ reading: session.group.id, day: 'u0' }));
      await expect(second.locator('.reading-card-head time')).toHaveAttribute('dateTime', date(-7));
      await expect(reading(second, 'Rdz 2')).toHaveAttribute('aria-pressed', 'true');
    } finally { await other.close(); }
    expect((await readGroup(request, session)).planDays).toEqual(session.group.planDays);
    await fitsViewport(page);
  });
}

test('startup uses the incomplete personal portion on a rest day and advances only on reopening', async ({ page, request }) => {
  const start = new Date(); start.setUTCHours(12,0,0,0); start.setUTCDate(start.getUTCDate() + (8 - start.getUTCDay()) % 7 + 7);
  const iso = d => d.toISOString().slice(0,10);
  const shift = days => { const d = new Date(start); d.setUTCDate(d.getUTCDate()+days); return iso(d); };
  const input = inputPlan('startup-personal-rest'); input.startDate = iso(start);
  input.planDays = [{ id:'personal-week', index:0, date:iso(start), title:'Tydzień', segments:[{ id:'personal-source', label:'Rdz 1–12', section:'ST' }] }];
  const created = await request.post('/api/groups', { data:input }); expect(created.status()).toBe(201);
  const session = await created.json(); test.info().annotations.push({ type:'test-plan', description:session.group.id });
  const tempo = await request.post(`/api/groups/${session.group.id}/personal-tempo`, { data:{ ...session.credentials, days:[1,3,5], expectedVersion:0, expectedPlanRevision:'', timeZone:'UTC' } });
  expect(tempo.status()).toBe(200);
  const progress = await request.post(`/api/groups/${session.group.id}/progress`, { data:{ ...session.credentials, segmentId:'personal-source', completed:true, indices:[0,1,2,3,4] } });
  expect(progress.status()).toBe(200);
  await page.clock.install({ time:new Date(shift(3)+'T12:00:00Z') });
  await page.addInitScript(credentials => localStorage.setItem('plan-czytania-biblii-credentials',JSON.stringify(credentials)),session.credentials);
  let writes=0; page.on('request',r=>{ if(r.method()==='POST'&&new URL(r.url()).pathname.endsWith('/progress'))writes++; });
  await page.goto('/');
  await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime',shift(2));
  await expect(reading(page,'Rdz 5')).toHaveAttribute('aria-pressed','true');
  await expect(reading(page,'Rdz 6')).toHaveAttribute('aria-pressed','false');
  await expect(page.locator('.simple-day > .reading-rest-hint')).toHaveText(restHint);
  expect(writes).toBe(0);
  for(const [label,index] of [['Rdz 6',5],['Rdz 7',6],['Rdz 8',7]]) {
    await reading(page,label).click();
    await expect.poll(async()=> (await readGroup(request,session)).chapterProgress[session.credentials.memberId]['personal-source']).toEqual(Array.from({length:index+1},(_,i)=>i));
  }
  await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime',shift(2));
  await page.reload();
  await expect(page.locator('.reading-card-head time')).toHaveAttribute('dateTime',shift(4));
  await expect(reading(page,'Rdz 9')).toHaveAttribute('aria-pressed','false');
  const current=await readGroup(request,session);
  expect(current.planDays).toEqual(session.group.planDays);
  expect(current.progress[session.credentials.memberId]['personal-source']).toBeUndefined();
});

test('completed chapter remains visible when reopening a partial range', async ({ page, request }) => {
  const input = inputPlan('partial-range-visible');
  input.startDate = date(-1);
  input.planDays = [{ id: 'partial-day', index: 0, date: date(-1), title: 'Czytanie', segments: [
    { id: 'genesis', label: 'Rdz 47–48', section: 'ST' },
    { id: 'mark', label: 'Mk 16', section: 'NT' },
  ] }];
  const created = await request.post('/api/groups', { data: input });
  expect(created.status()).toBe(201);
  const session = await created.json();
  test.info().annotations.push({ type: 'test-plan', description: session.group.id });
  const marked = await request.post(`/api/groups/${session.group.id}/progress`, { data: {
    ...session.credentials, segmentId: 'genesis', indices: [0], completed: true,
  } });
  expect(marked.status()).toBe(200);
  await saveProgress(request, session, 'mark');
  await openPlan(page, session);
  for (const [label, checked] of [['Rdz 47', 'true'], ['Rdz 48', 'false'], ['Mk 16', 'true']]) {
    await expect(reading(page, label)).toHaveAttribute('aria-pressed', checked);
  }
  await page.reload();
  await expect(reading(page, 'Rdz 47')).toHaveAttribute('aria-pressed', 'true');
  await expect(reading(page, 'Rdz 48')).toHaveAttribute('aria-pressed', 'false');
  expect((await readGroup(request, session)).chapterProgress[session.credentials.memberId].genesis).toEqual([0]);
});

const markReading = (page, label) => page.getByRole('button', { name: 'Zaznacz postęp · ' + label, exact: true });

test('UX comparisons are independent, keep the same card and work through both finishes', async ({ request, page }) => {
  const session = await timeline(request, 'ux-switches', [0, 1]);
  await page.setViewportSize({ width: 390, height: 844 });
  await openPlan(page, session);
  await expect(page.locator('.ux-switch')).toHaveCount(0);
  await page.goto('/?ux=test');
  await expect(page.locator('.ux-security')).toHaveCount(0);
  await expect(page.locator('.ux-note')).toContainText('Zaczynamy');
  await page.locator('.ux-switch').click();
  await expect(page.getByRole('switch')).toHaveCount(15);
  await page.getByText('Przed · wyłącz wszystkie').click();
  await page.getByRole('switch', { name: 'Czytanie na pierwszym miejscu' }).check();
  await page.getByText('Gotowe', { exact: true }).click();
  await page.reload();
  await expect(page.locator('.ux-reading-title')).toContainText('Twoje czytanie na dziś');
  await expect(page.locator('.ux-security')).toHaveCount(0);
  await expectSaved(request, session, []);
  await page.locator('.ux-switch').click();
  await page.getByText('Po · włącz wszystkie').click();
  await page.getByText('Gotowe', { exact: true }).click();
  await tab(page, 'Grupa').click();
  await expect(page.locator('.ux-admin')).toContainText('Bez rozpoczęcia');
  await expect(page.locator('.ux-community')).toContainText('Do przeczytania');
  await expect(page.locator('.rank-number')).toHaveCount(0);
  await fitsViewport(page);
  await tab(page, 'Czytaj').click();
  await markReading(page, 'Rdz 1').click();
  await markReading(page, 'Mt 1').click();
  await expect(page.locator('.ux-done')).toContainText('Na dziś gotowe');
  await expect(page.locator('.reading-card-head time')).toHaveAttribute('datetime', TODAY);
  await page.getByRole('button', { name: 'Czytaj dalej', exact: true }).click();
  await markReading(page, 'Rdz 2').click();
  await markReading(page, 'Mt 2').click();
  await expect(page.locator('.ux-finish')).toContainText('Plan ukończony');
  await page.getByRole('button', { name: 'Historia czytań' }).click();
  await expect(page.locator('.plan-day-row.complete')).toHaveCount(2);
  await expectSaved(request, session, ['t0a', 't0b', 't1a', 't1b']);
});

test('returning to group pace is confirmed, persists and can be reversed without losing marks', async ({ request, page }) => {
  const session = await timeline(request, 'ux-return', [-31, -30, -10, -8, 0, 1]);
  await openPlan(page, session);
  await page.goto('/?ux=test');
  await expect(page.locator('.ux-comeback')).toContainText('Dobrze, że wracasz');
  await page.getByRole('button', { name: /Dołącz do miejsca grupy/ }).click();
  await page.getByRole('button', { name: 'Anuluj', exact: true }).click();
  await expectSaved(request, session, []);
  await page.getByRole('button', { name: /Dołącz do miejsca grupy/ }).click();
  await page.getByText('Potwierdź pominięcie', { exact: true }).click();
  await expect(reading(page, 'Rdz 5')).toBeVisible();
  await markReading(page, 'Rdz 5').click();
  await expectSaved(request, session, ['t4a']);
  await page.reload();
  await expect(markReading(page, 'Rdz 5')).toHaveAttribute('aria-pressed', 'true');
  await tab(page, 'Plan').click();
  await page.getByText('Włącz pominięte czytania', { exact: true }).click();
  await page.getByText('Potwierdź powrót do początku', { exact: true }).click();
  await expect(page.locator('.personal-start-notice:visible')).toHaveCount(0);
  await tab(page, 'Czytaj').click();
  await expect(reading(page, 'Rdz 1')).toBeVisible();
  await expectSaved(request, session, ['t4a']);
});

test('DEV batch preview saves and undoes only new marks through the plan API', async ({ request, page }) => {
  const session = await timeline(request, 'ux-batch', [0, 1]);
  await openPlan(page, session);
  await page.goto('/?ux=test');
  await markReading(page, 'Rdz 1').click();
  await expectSaved(request, session, ['t0a']);
  await expect(page.locator('.reading-home .reading-tool')).toHaveCount(0);
  await tab(page, 'Plan').click();
  await page.locator('summary').getByText('Szybkie uzupełnianie postępu', { exact: true }).click();
  await page.getByRole('button', { name: 'Zaznacz całą porcję' }).click();
  await expect(page.locator('.reading-tool-preview')).toContainText('Mt 1');
  await expectSaved(request, session, ['t0a']);
  await page.getByRole('button', { name: 'Zapisz zaznaczenia' }).click();
  await expect(page.getByRole('button', { name: 'Cofnij ostatnią operację' })).toBeVisible();
  await expectSaved(request, session, ['t0a', 't0b']);
  await page.getByRole('button', { name: 'Cofnij ostatnią operację' }).click();
  await expect(page.getByText('Cofnięte zaznaczenia: 1.')).toBeVisible();
  await expectSaved(request, session, ['t0a']);
});

test('a passage links directly to the chosen translation and the portion box saves every fragment', async ({ request, page }) => {
  const session = await timeline(request, 'ux-bible-portion', [0, 1]);
  await page.setViewportSize({ width: 390, height: 844 });
  await openPlan(page, session);
  await page.goto('/?ux=test');
  const passage = page.getByRole('link', { name: 'Rdz 1', exact: true });
  await expect(passage).toHaveAttribute('href', 'https://www.bible.com/pl/bible/138/GEN.1');
  await expect(passage).toHaveAttribute('target', '_blank');
  const hint = page.getByText('Czytaj prosto z planu');
  await expect(hint).toBeVisible();
  await page.getByRole('button', { name: 'Zamknij podpowiedź o Biblii' }).click();
  await expect(hint).toHaveCount(0);
  await page.reload();
  await expect(passage).toBeVisible();
  await expect(hint).toHaveCount(0);
  await tab(page, 'Ustawienia').click();
  await expect(page.getByRole('switch', { name: 'Otwieraj rozdziały w Biblii' })).toHaveCount(0);
  await page.getByRole('button', { name: 'Linki do Biblii' }).click();
  await page.getByLabel('Przekład Biblii').selectOption('3490');
  const links = page.getByRole('switch', { name: 'Otwieraj rozdziały w Biblii' });
  await links.uncheck();
  await tab(page, 'Czytaj').click();
  await page.reload();
  await expect(page.getByRole('button', { name: 'Rdz 1', exact: true })).toBeVisible();
  await expect(passage).toHaveCount(0);
  await tab(page, 'Ustawienia').click();
  await page.getByRole('button', { name: 'Linki do Biblii' }).click();
  await links.check();
  await expect(page.getByLabel('Przekład Biblii')).toHaveValue('3490');
  await tab(page, 'Czytaj').click();
  await expect(passage).toHaveAttribute('href', 'https://www.bible.com/pl/bible/3490/GEN.1');
  await expectSaved(request, session, []);
  await markReading(page, 'Rdz 1').click();
  await expectSaved(request, session, ['t0a']);
  const portion = page.getByRole('checkbox', { name: 'Cała porcja' });
  await expect(portion).toHaveJSProperty('indeterminate', true);
  await portion.check();
  await expect(portion).toBeChecked();
  await expectSaved(request, session, ['t0a', 't0b']);
  await portion.uncheck();
  await expectSaved(request, session, []);
});
