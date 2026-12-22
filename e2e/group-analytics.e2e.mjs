import { test, expect } from './fixtures.mjs';
import { createPlan, openPlan, tab } from './helpers.mjs';

test('admin can read metric explanations and participants see their regular group view', async ({ request, page, browser }) => {
  const owner = await createPlan(request, 'group-analytics');
  const response = await request.post(`/api/groups/${owner.group.id}/join`, {
    data: { name: 'Uczestnik E2E', inviteToken: owner.credentials.inviteToken },
  });
  expect(response.status()).toBe(201);
  const participant = await response.json();

  await openPlan(page, owner);
  await tab(page, 'Grupa').click();
  await page.getByRole('button', { name: 'Analityka', exact: true }).click();
  const trigger = page.locator('summary[aria-label="Jak liczymy: Aktywni uczestnicy"]');
  await trigger.click();
  await expect(page.getByText(/Liczymy każdą osobę z grupy raz/)).toBeVisible();
  await trigger.press('Escape');
  await expect(page.getByText(/Liczymy każdą osobę z grupy raz/)).toBeHidden();
  await page.getByRole('button', { name: '30 dni' }).click();
  await expect(page.getByText(/w okresach 5-dniowych/)).toBeVisible();

  const other = await browser.newPage({ baseURL: test.info().project.use.baseURL });
  try {
    await openPlan(other, participant);
    await tab(other, 'Grupa').click();
    await expect(other.getByRole('button', { name: 'Analityka', exact: true })).toHaveCount(0);
  } finally { await other.close(); }
});
