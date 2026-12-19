import { expect, test } from '@playwright/test';

async function startDemo(page) {
  await page.goto('/');
  await page.getByRole('button', { name: /Vyskúšať ukážkový rozhovor bez prihlásenia/ }).click();
  await expect(page.getByRole('status').filter({ hasText: 'Ukážkový režim nanečisto' })).toBeVisible();
}

async function openMore(page) {
  const menu = page.locator('#header-more-content');
  if (!(await menu.isVisible())) {
    await page.getByRole('button', { name: 'Rozšírené funkcie' }).click();
  }
  await expect(menu).toBeVisible();
}

test('demo chat actions work without signing in', async ({ page }) => {
  const pageErrors = [];
  page.on('pageerror', (error) => pageErrors.push(String(error)));

  await startDemo(page);
  await expect(page.locator('.message-body').filter({ hasText: 'Mám pocit, že posledný týždeň' })).toBeVisible();

  await page.locator('#message-input').fill('To vôbec nie je pravda, vždy len ty!');
  await page.locator('#soften-tone-button').click();
  const softened = await page.locator('#message-input').inputValue();
  expect(softened).toMatch(/pokojne|vypočuli|vnímaš/i);
  await page.locator('#message-form').evaluate((form) => form.requestSubmit());
  await expect(page.locator('.message-body').filter({ hasText: 'Cítim sa v tejto situácii preťažená' })).toBeVisible();
  await expect(page.locator('.message-body').filter({ hasText: 'Chápem, že si po práci unavená' })).toBeVisible();

  const beforeMediator = await page.locator('.message-mediator').count();
  await page.locator('#mediate-button').click();
  await expect.poll(async () => page.locator('.message-mediator').count()).toBeGreaterThan(beforeMediator);

  await page.locator('#message-input').fill('Cítim sa preťažená a potrebujem pokoj.');
  await page.locator('#coach-button').click();
  await expect(page.locator('#coach-result')).toContainText('ukážka');
  await expect(page.locator('#coach-button .coach-label')).toHaveText('Kouč');
  await page.locator('#coach-close').click();
  await page.locator('#message-input').fill('Ešte jedna správa pre kouča, prosím.');
  await page.locator('#coach-button').click();
  await expect(page.locator('#coach-result')).toContainText('ukážka');
  await expect(page.locator('#coach-button .coach-label')).toHaveText('Kouč');
  await page.locator('#coach-close').click();

  await openMore(page);
  await page.locator('#propose-agreement-button').click();
  await page.locator('#agreement-proposal-input').fill('V nedeľu večer si vyhradíme 20 minút na spoločné plánovanie domácnosti.');
  await page.locator('#agreement-form').evaluate((form) => form.requestSubmit());
  await expect(page.getByText('navrhuje dohodu na spoločné posúdenie')).toBeVisible();
  await expect(page.locator('#agreement-error')).toBeHidden();
  await page.getByRole('button', { name: '✕ Zamietnuť' }).click();
  await expect(page.getByRole('button', { name: 'Upraviť a navrhnúť novú verziu' })).toBeVisible();
  await expect(page.locator('#chat-error')).toBeHidden();

  await openMore(page);
  await page.locator('#timeout-button').click();
  await expect(page.locator('#timeout-overlay')).toBeVisible();
  await page.locator('#timeout-notify').click();
  await expect(page.locator('#timeout-hint')).toContainText('vedia');
  await expect(page.locator('#timeout-hint')).not.toContainText('nepodarilo');
  await expect(page.getByText(/na vydýchnutie/)).toBeVisible();
  await page.locator('#timeout-close').click();
  await expect(page.locator('#timeout-overlay')).toBeHidden();

  await openMore(page);
  await page.locator('#export-button').click();
  const downloadPromise = page.waitForEvent('download');
  await page.locator('#export-md-button').click();
  const download = await downloadPromise;
  expect(download.suggestedFilename()).toContain('Zapisnica-MED-DEMO01');
  await expect(page.locator('#chat-error')).toBeHidden();

  await openMore(page);
  await page.locator('#menu-analyze-button').click();
  await page.locator('#analyze-text-input').fill('Peter: Vždy všetko robím sám.\nLucia: To nie je pravda, som unavená z práce.');
  await page.locator('#analyze-form').evaluate((form) => form.requestSubmit());
  await expect(page.locator('#analyze-result')).toContainText('napätie');
  await expect(page.locator('#analyze-error')).toBeHidden();
  await page.locator('#analyze-close-x').click();

  await page.locator('#message-input').fill('Bojím sa o život, vyhráža sa mi.');
  await page.locator('#message-form').evaluate((form) => form.requestSubmit());
  await expect(page.locator('#crisis-inline-banner')).toBeVisible();

  await openMore(page);
  await page.locator('#blind-sync-button').click();
  await page.locator('#blind-sync-input').fill('Potrebujem jasný plán domácich úloh bez výčitiek.');
  await page.locator('#blind-sync-form').evaluate((form) => form.requestSubmit());
  await expect(page.getByText('Spoločná karta porozumenia')).toBeVisible();
  await page.locator('#blind-sync-cancel').click();

  const reaction = page.locator('.reaction-btn').first();
  await reaction.click();
  await expect(page.locator('.reaction-btn.is-active').first()).toBeVisible();

  await openMore(page);
  await page.locator('#menu-invite-button').click();
  await expect(page.locator('#invite-link-input')).toHaveValue(/MED-DEMO01/);
  await expect(page.locator('#chat-notice')).toContainText('V ukážke je odkaz len na skúšku');
  await page.locator('#invite-done').click();

  await openMore(page);
  await page.locator('#delete-case-button').click();
  await page.locator('#delete-confirm').click();
  await expect(page.locator('#login-view')).toBeVisible();
  await expect(page.locator('#chat-view')).toBeHidden();
  await expect(page.locator('#login-error')).toContainText('Ukážkový rozhovor bol ukončený');
  expect(pageErrors).toEqual([]);
});

test('invite landing asks for a nickname before joining', async ({ page }) => {
  await page.goto('/#invite=MED-A1B2C3&p=tajneheslo&t=Dom%C3%A1cnos%C5%A5&from=Lucia');
  await expect(page.locator('#invite-landing-card')).toBeVisible();
  await expect(page.locator('#invite-landing-title')).toContainText('Domácnosť');
  await page.locator('#invite-guest-join-button').click();
  await expect(page.locator('#login-error')).toContainText(/meno|prezývku/i);
});

test('privacy page is reachable', async ({ page }) => {
  await page.goto('/privacy.html');
  await expect(page.getByRole('heading').first()).toBeVisible();
});

test('coach close stays reachable on a short desktop window', async ({ page }) => {
  await page.setViewportSize({ width: 1280, height: 720 });
  await startDemo(page);
  await page.locator('#message-input').fill('Cítim sa preťažená a potrebujem pokoj.');
  await page.locator('#message-input').blur();
  await page.locator('#coach-button').click();
  await expect(page.locator('#coach-result')).toContainText('ukážka');
  await page.locator('#coach-close').click();
  await expect(page.locator('#coach-drawer')).toBeHidden();
});

test('demo layout fits a phone width', async ({ page }) => {
  await page.setViewportSize({ width: 390, height: 844 });
  await startDemo(page);
  const overflow = await page.evaluate(() => document.documentElement.scrollWidth - document.documentElement.clientWidth);
  expect(overflow).toBeLessThanOrEqual(2);
  await expect(page.locator('#message-input')).toBeVisible();
  await expect(page.locator('#send-button')).toBeVisible();
  await openMore(page);
});
