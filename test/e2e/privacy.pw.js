const { test, expect } = require('./fixtures');
const { installMediaMocks, makeUser, registerViaUi } = require('./helpers');

test('privacy settings save and survive reload on desktop and mobile', async ({ page }) => {
  await installMediaMocks(page);
  await registerViaUi(page, makeUser('privacy'));
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsPrivacyPanel').click();
  await expect(page.locator('#privacySettingsModal')).toBeVisible();
  await expect(page.locator('#privacySave')).toBeEnabled();
  await expect(page.locator('#privacyOnline')).toHaveValue('contacts');
  await page.locator('#privacyOnline').selectOption('nobody');
  await page.locator('#privacyLastSeen').selectOption('contacts');
  await page.locator('#privacySave').click();
  await expect(page.locator('#privacyStatus')).toContainText(/Saved|Сохранено/);
  await page.reload();
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsPrivacyPanel').click();
  await expect(page.locator('#privacySave')).toBeEnabled();
  await expect(page.locator('#privacyOnline')).toHaveValue('nobody');
  await expect(page.locator('#privacyLastSeen')).toHaveValue('contacts');
});
