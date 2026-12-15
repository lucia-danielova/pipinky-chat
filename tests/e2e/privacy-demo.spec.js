import { expect, test } from '@playwright/test';

test('demo guide, privacy explanation, and neutrality check work without signing in', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Vyskúšať ukážkový rozhovor bez prihlásenia/ }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Ukážkový režim nanečisto' })).toBeVisible();
  await expect(page.locator('#mediate-button')).toContainText('Vyvolať mediátora');
  await expect(page.locator('#topic-anchor-bar')).toBeHidden();
  await page.locator('#room-info-toggle').click();
  await expect(page.locator('#topic-anchor-bar')).toBeVisible();
  await page.locator('#topic-anchor-close').click();
  await expect(page.locator('#topic-anchor-bar')).toBeHidden();

  await expect(page.locator('#mediation-scene-stage')).toBeHidden();
  await page.locator('#scene-compact-toggle').click();
  await expect(page.locator('#mediation-scene-stage')).toBeVisible();
  await page.locator('#scene-compact-toggle').click();
  await expect(page.locator('#mediation-scene-stage')).toBeHidden();

  await page.context().setOffline(true);
  await expect(page.getByText(/Ste offline\. Správy neboli odoslané/)).toBeVisible();
  await page.context().setOffline(false);
  await expect(page.locator('#offline-status-banner')).toBeHidden();

  await page.getByRole('button', { name: 'Rozšírené funkcie' }).click();
  await page.getByRole('button', { name: 'Informácie o súkromí v tomto rozhovore' }).click();
  await expect(page.getByRole('dialog', { name: 'Súkromie a spracovanie údajov' })).toBeVisible();
  await expect(page.getByText('Odpovede mediátora v deme sú nasimulované v zariadení')).toBeVisible();
  await page.getByRole('button', { name: 'Rozumiem', exact: true }).click();

  await page.getByRole('button', { name: 'Sprievodca' }).click();
  const guide = page.getByRole('dialog', { name: '1. Ukážkový chat' });
  await expect(guide).toBeVisible();
  await page.getByRole('button', { name: 'Ďalej' }).click();
  await expect(page.getByRole('dialog', { name: '2. Mediátor a nestrannosť' })).toBeVisible();
  await page.getByRole('button', { name: 'Ďalej' }).click();
  await expect(page.getByRole('dialog', { name: '3. Súkromie a prestávka' })).toBeVisible();
  await page.getByRole('button', { name: 'Hotovo' }).click();

  await page.getByRole('button', { name: 'Rozšírené funkcie' }).click();
  await page.getByRole('button', { name: 'Požiadať AI mediátora o kontrolu nestrannosti' }).click();
  await expect(page.getByText(/chcem zostať úplne nestranný/i)).toBeVisible();
});
