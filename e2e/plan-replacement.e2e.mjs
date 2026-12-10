import { test, expect } from './fixtures.mjs';
import { readFile } from 'node:fs/promises';
import { parsePlanCsv } from '../src/lib/csv.ts';
import { createPlan, saveProgress, readGroup, expectSaved, openPlan, tab, reading, TODAY, openSettings } from './helpers.mjs';

const path = session => `/api/groups/${session.group.id}/plan`;
function input(session, labels, expectedRevision = '') {
  return { ...session.credentials, startDate: TODAY, frequency: { kind: 'daily', days: [] }, expectedRevision,
    planDays: labels.map((label, index) => ({ id: 'new-day-' + index, index, date: TODAY, title: 'Nowy dzień',
      segments: [{ id: 'new-segment-' + index, label, section: 'Czytanie' }] })),
  };
}

test('replacement keeps all members, occurrence timestamps and log identity through repeated reorders', async ({ request }) => {
  const owner = await createPlan(request, 'replace-api');
  const joined = await request.post(`/api/groups/${owner.group.id}/join`, {
    data: { name: 'Anna E2E', inviteToken: owner.credentials.inviteToken },
  });
  expect(joined.status()).toBe(201);
  const member = await joined.json();
  await saveProgress(request, owner, 's0');
  await saveProgress(request, member, 's1');
  const before = await readGroup(request, owner);
  const data = input(owner, ['Mt 1', 'J 1', 'Rdz 1']);
  expect((await request.post(path(owner), { data: { ...data, ...member.credentials } })).status()).toBe(403);
  expect((await request.post(path(owner), { data: { ...data, token: 'invalid' } })).status()).toBe(401);
  expect((await request.post(path(owner), { data: { ...data, planDays: [] } })).status()).toBe(400);
  const response = await request.post(path(owner), { data });
  expect(response.status()).toBe(200);
  const first = await response.json();
  expect(first.members).toEqual(before.members);
  expect(first.analyticsPlanId).toBe(before.analyticsPlanId);
  expect(first.planTemplate).toBe("custom_csv");
  expect(first.planVersion).toBe(1);
  expect(first.progress).toEqual(before.progress);
  expect(first.planDays.map(day => day.segments[0].id)).toEqual(['s1', expect.any(String), 's0']);
  const added = first.planDays[1].segments[0].id;
  expect(added).not.toBe('s0');
  await saveProgress(request, member, added);
  await saveProgress(request, owner, 's0', false);
  expect((await request.post(path(owner), { data })).status()).toBe(409);
  const secondResponse = await request.post(path(owner), { data: input(owner, ['Rdz 1', 'J 1'], first.planRevision) });
  expect(secondResponse.status()).toBe(200);
  const second = await secondResponse.json();
  expect(second.planVersion).toBe(2);
  expect(second.analyticsPlanId).toBe(before.analyticsPlanId);
  expect(second.planDays[1].segments[0].id).toBe(added);
  await expectSaved(request, member, [added]);
  await expectSaved(request, owner, []);
  expect((await request.post(`/api/groups/${owner.group.id}/progress`, { data: {
    ...member.credentials, segmentId: 's1', completed: true,
  } })).status()).toBe(400);
  const invite = await request.post(`/api/groups/${owner.group.id}/invite`, { data: owner.credentials });
  expect(invite.status()).toBe(200);
});

test('administrator previews lost marks, imports CSV, retains progress after reload and opens the first unread day', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const owner = await createPlan(request, 'replace-ui');
  await saveProgress(request, owner, 's0');
  await saveProgress(request, owner, 's2');
  await openPlan(page, owner);
  await openSettings(page, 'Plan grupy');
  await page.getByRole('button', { name: 'Podmień plan', exact: true }).click();
  await page.getByLabel('Nowy plan CSV').setInputFiles({ name: 'nowy.csv', mimeType: 'text/csv',
    buffer: Buffer.from('tytuł,czytanie\nPierwszy,Rdz 1\nDrugi,J 1\nTrzeci,Mt 1\n'),
  });
  await page.getByLabel('Data rozpoczęcia').fill(TODAY);
  const layout = await page.locator('.plan-replacement').evaluate(card => {
    const bounds = card.getBoundingClientRect();
    const form = card.querySelector('form').getBoundingClientRect();
    const previous = card.previousElementSibling.getBoundingClientRect();
    const action = card.querySelector('button[type=submit]').getBoundingClientRect();
    const cancel = card.querySelector('.replacement-actions .link-button').getBoundingClientRect();
    return { left: form.left - bounds.left, right: bounds.right - form.right,
      topGap: bounds.top - previous.bottom, buttonHeight: action.height,
      actionsStacked: cancel.top >= action.bottom,
      overflows: document.documentElement.scrollWidth > window.innerWidth };
  });
  expect(layout.left).toBeGreaterThanOrEqual(16);
  expect(layout.right).toBeGreaterThanOrEqual(16);
  expect(layout.topGap).toBeGreaterThanOrEqual(12);
  expect(layout.buttonHeight).toBeGreaterThanOrEqual(44);
  expect(layout.actionsStacked).toBe(true);
  expect(layout.overflows).toBe(false);
  const preview = page.getByLabel('Podgląd zachowanego postępu');
  await expect(preview).toContainText('Dopasowane fragmenty: 2 z 3.');
  await expect(preview.getByRole('row').filter({ hasText: 'Tester E2E' }).getByRole('cell')).toHaveText(['Tester E2E', '1', '1', '1 z 3']);
  await expect(preview).toContainText('Dzień nowego planu liczymy jako ukończony, jeśli wszystkie jego fragmenty są już przeczytane.');
  await expect(preview.locator('th').filter({ hasText: /^Pełne dni$/ })).toBeVisible();
  expect(await preview.locator('.replacement-table').evaluate(table => table.scrollWidth <= table.clientWidth)).toBe(true);
  await expect(preview.getByRole('alert')).toContainText('Nie zostaną przeniesione');
  const saved = page.waitForResponse(response => new URL(response.url()).pathname === path(owner));
  await page.getByRole('button', { name: 'Podmień plan dla całej grupy', exact: true }).click();
  expect((await saved).status()).toBe(200);
  await expect(page.getByRole('status').filter({ hasText: 'Plan został podmieniony' })).toBeVisible();
  await expectSaved(request, owner, ['s0']);
  await tab(page, 'Czytaj').click();
  await expect(reading(page, 'J 1')).toBeVisible();
  await page.reload();
  await expect(reading(page, 'J 1')).toBeVisible();
  await tab(page, 'Plan').click();
  await expect(page.locator('.simple-content')).toContainText('Rdz 1');
  await openSettings(page, 'Informacje o planie');
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz plan CSV', exact: true }).click();
  const file = await downloaded;
  expect(file.suggestedFilename()).toMatch(/\.csv$/);
  const exported = parsePlanCsv(await readFile(await file.path(), 'utf8'));
  const current = await readGroup(request, owner);
  expect(exported.map(day => ({ date: day.date, title: day.title, labels: day.segments.map(segment => segment.label) })))
    .toEqual(current.planDays.map(day => ({ date: day.date, title: day.title, labels: day.segments.map(segment => segment.label) })));
});

test('a participant cannot see the replacement action', async ({ page, request }) => {
  const owner = await createPlan(request, 'replace-participant');
  const joined = await request.post(`/api/groups/${owner.group.id}/join`, { data: {
    name: 'Anna E2E', inviteToken: owner.credentials.inviteToken,
  } });
  expect(joined.status()).toBe(201);
  await openPlan(page, await joined.json());
  await tab(page, 'Ustawienia').click();
  await expect(page.getByRole('heading', { name: 'Zarządzanie grupą' })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Plan grupy', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Podmień plan', exact: true })).toHaveCount(0);
  await expect(page.getByRole('button', { name: 'Zresetuj plan', exact: true })).toHaveCount(0);
  await page.getByRole('button', { name: 'Informacje o planie', exact: true }).click();
  const downloaded = page.waitForEvent('download');
  await page.getByRole('button', { name: 'Pobierz plan CSV', exact: true }).click();
  const file = await downloaded;
  expect(parsePlanCsv(await readFile(await file.path(), 'utf8')).flatMap(day => day.segments.map(segment => segment.label)))
    .toEqual(owner.group.planDays.flatMap(day => day.segments.map(segment => segment.label)));
});

test('administrator restores the previous plan and group progress through confirmation and reload', async ({ page, request }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  const owner = await createPlan(request, 'restore-plan');
  const joined = await request.post(`/api/groups/${owner.group.id}/join`, { data: {
    name: 'Anna E2E', inviteToken: owner.credentials.inviteToken,
  } });
  expect(joined.status()).toBe(201);
  const member = await joined.json();
  await saveProgress(request, owner, 's0');
  await saveProgress(request, member, 's2');
  const before = await readGroup(request, owner);
  const response = await request.post(path(owner), { data: input(owner, ['Rdz 1', 'J 1']) });
  expect(response.status()).toBe(200);
  const replaced = await response.json();
  expect(replaced.previousPlan).toBeUndefined();
  expect(Date.parse(replaced.planRestore.expiresAt) - Date.parse(replaced.planRestore.savedAt)).toBe(7 * 86400000);
  await saveProgress(request, owner, 's0', false);
  await saveProgress(request, member, replaced.planDays[1].segments[0].id);
  const restorePath = path(owner) + '/restore';
  const data = { ...owner.credentials, expectedRevision: replaced.planRevision };
  expect((await request.post(restorePath, { data: { ...data, ...member.credentials } })).status()).toBe(403);
  expect((await request.post(restorePath, { data: { ...data, expectedRevision: '' } })).status()).toBe(409);
  await openPlan(page, owner);
  await openSettings(page, 'Plan grupy');
  const card = page.locator('.plan-restore');
  await expect(card).toContainText('przez 7 dni od zmiany planu');
  await card.getByRole('button', { name: 'Przywróć poprzedni plan', exact: true }).click();
  const confirmation = page.getByRole('group', { name: 'Potwierdź przywrócenie planu' });
  await expect(confirmation).toContainText('Późniejsze zaznaczenia zostaną cofnięte');
  await confirmation.getByRole('button', { name: 'Anuluj przywracanie', exact: true }).click();
  await expect(confirmation).toHaveCount(0);
  expect((await readGroup(request, owner)).planRevision).toBe(replaced.planRevision);
  await card.getByRole('button', { name: 'Przywróć poprzedni plan', exact: true }).click();
  const restoredResponse = page.waitForResponse(response => new URL(response.url()).pathname === restorePath);
  await page.getByRole('button', { name: 'Przywróć plan i postęp grupy', exact: true }).click();
  expect((await restoredResponse).status()).toBe(200);
  await expect(page.getByRole('status').filter({ hasText: 'Poprzedni plan i postęp grupy' })).toBeVisible();
  await expect(card).toHaveCount(0);
  const restored = await readGroup(request, owner);
  expect(restored.members).toEqual(before.members);
  expect(restored.planVersion).toBe(2);
  expect(restored.planDays.map(day => day.segments.map(segment => segment.label)))
    .toEqual(before.planDays.map(day => day.segments.map(segment => segment.label)));
  const first = restored.planDays[0].segments[0].id;
  const psalm = restored.planDays.flatMap(day => day.segments)[before.planDays.flatMap(day => day.segments).findIndex(segment => segment.id === "s2")].id;
  expect(restored.progress).toEqual({ [owner.credentials.memberId]: { [first]: before.progress[owner.credentials.memberId].s0 },
    [member.credentials.memberId]: { [psalm]: before.progress[member.credentials.memberId].s2 } });
  expect((await request.post(restorePath, { data: { ...data, expectedRevision: restored.planRevision } })).status()).toBe(404);
  await page.reload();
  await tab(page, 'Plan').click();
  await expect(page.locator('.simple-content')).toContainText('Rdz 1');
  await expectSaved(request, owner, [first]);
  await expectSaved(request, member, [psalm]);
  await saveProgress(request, owner, first, false);
  await expectSaved(request, owner, []);
  await saveProgress(request, owner, first);
  await expectSaved(request, owner, [first]);
});

test('administrator confirms a new start and clears reading marks for the whole group', async ({ page, request }) => {
  const owner = await createPlan(request, 'reset-plan');
  const joined = await request.post(`/api/groups/${owner.group.id}/join`, {
    data: { name: 'Anna E2E', inviteToken: owner.credentials.inviteToken },
  });
  expect(joined.status()).toBe(201);
  const member = await joined.json();
  await saveProgress(request, owner, 's0');
  await saveProgress(request, member, 's1');
  await openPlan(page, owner);
  await openSettings(page, 'Plan grupy');
  const action = page.getByRole('button', { name: 'Zresetuj plan', exact: true });
  const form = page.getByRole('form', { name: 'Reset planu grupy' });
  await action.click();
  await form.getByRole('button', { name: 'Anuluj reset' }).click();
  await expect(form).toHaveCount(0);
  await expectSaved(request, owner, ['s0']);
  await expectSaved(request, member, ['s1']);

  await action.click();
  await form.getByLabel('Nowa data rozpoczęcia').fill(TODAY);
  const response = page.waitForResponse(item => new URL(item.url()).pathname === path(owner) + '/reset');
  await form.getByRole('button', { name: 'Zresetuj plan dla całej grupy' }).click();
  expect((await response).status()).toBe(200);
  await expect(page.getByRole('status').filter({ hasText: 'Plan został zresetowany' })).toBeVisible();
  await expectSaved(request, owner, []);
  await expectSaved(request, member, []);
  const fresh = await readGroup(request, owner);
  expect(fresh.startDate).toBe(TODAY);
  expect(fresh.planDays.flatMap(day => day.segments.map(segment => segment.label)))
    .toEqual(owner.group.planDays.flatMap(day => day.segments.map(segment => segment.label)));
  await page.reload();
  await openSettings(page, 'Plan grupy');
  await expect(page.getByRole('button', { name: 'Przywróć poprzedni plan' })).toBeVisible();
});
