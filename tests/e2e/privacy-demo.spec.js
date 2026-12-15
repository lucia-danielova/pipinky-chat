import { expect, test } from '@playwright/test';

test('demo guide, privacy explanation, and neutrality check work without signing in', async ({ page }) => {
  await page.goto('/');
  await page.getByRole('button', { name: /Vyskúšať ukážkový rozhovor bez prihlásenia/ }).click();

  await expect(page.getByRole('status').filter({ hasText: 'Ukážkový režim nanečisto' })).toBeVisible();
  await expect(page.locator('#attach-button')).toHaveCount(0);
  await expect(page.locator('#sticker-button')).toHaveCount(0);
  await expect(page.locator('#soften-tone-button')).toBeVisible();
  await expect(page.locator('#starter-toggle-button')).toBeVisible();

  await expect(page.locator('#empty-starter-strip')).toBeHidden();
  await page.locator('#starter-toggle-button').click();
  await expect(page.locator('#empty-starter-strip')).toBeVisible();
  await page.locator('#starter-toggle-button').click();
  await expect(page.locator('#empty-starter-strip')).toBeHidden();

  await expect(page.locator('#mediate-button')).toContainText('Vyvolať mediátora');
  await expect(page.locator('#mediator-mode-popover')).toBeHidden();
  await page.locator('#mediator-mode-toggle').click();
  await expect(page.locator('#mediator-mode-popover')).toBeVisible();
  await expect(page.locator('.mediator-mode-option[data-mode="auto"]')).toBeVisible();
  await expect(page.locator('.mediator-mode-option[data-mode="needs"]')).toBeVisible();
  await expect(page.locator('.mediator-mode-option[data-mode="agreement"]')).toBeVisible();
  await page.locator('#mediator-mode-toggle').click();
  await expect(page.locator('#mediator-mode-popover')).toBeHidden();

  await expect(page.locator('#topic-anchor-bar')).toBeHidden();
  await page.locator('#room-info-toggle').click();
  await expect(page.locator('#topic-anchor-bar')).toBeVisible();
  await expect(page.locator('#copy-code-icon-btn')).toBeVisible();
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
  await page.locator('#memory-button').click();
  await expect(page.locator('#memory-tab-overview')).toBeVisible();
  await expect(page.locator('#memory-tab-agreements')).toBeVisible();
  await page.locator('#memory-tab-agreements').click();
  await expect(page.locator('#memory-agreements-pane')).toBeVisible();
  await page.locator('#memory-close').click();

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
  const mediatorCard = page.locator('.message-mediator').last();
  await expect(mediatorCard.locator('.mediator-neutrality-btn')).toContainText('Pripadá mi to jednostranné');
  await expect(mediatorCard).not.toContainText('Zjemniť tón');
});
