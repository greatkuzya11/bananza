const { test, expect } = require('./fixtures');
const { createApiSession, getContext, loginViaUi } = require('./helpers');

test('Telegram administrator tests the DeepSeek draft and opens shared AI settings without a bot token', async ({ page }) => {
  const { adminUser } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  await api.request('/api/admin/deepseek-ai-bots/settings', {
    method: 'PUT', json: { deepseek_api_key: 'telegram-asr-test-fixture' },
  });
  await loginViaUi(page, adminUser);
  await page.locator('#settingsBtn').click();
  await page.locator('#settingsTelegramBots').click();
  await expect(page.locator('#telegramBotProvider')).toHaveValue('whisper');
  await page.locator('#telegramBotTranscriptionEnabled + .toggle-slider').click();
  await page.locator('#telegramBotProvider').selectOption('deepseek');
  await expect(page.locator('#telegramBotModel')).toHaveValue('deepseek-asr');
  await expect(page.locator('#telegramBotModel')).toBeDisabled();
  await expect(page.locator('#telegramBotLanguage')).toBeDisabled();
  await expect(page.locator('#telegramBotDeepSeekHint')).toContainText('120');
  await expect(page.locator('#telegramBotProviderReadiness')).toHaveClass(/ready/);
  await page.locator('#telegramBotTestTranscription').click();
  await expect(page.locator('#telegramBotsStatus')).toContainText('deepseek-asr');
  await expect(page.locator('#telegramBotTestTranscription')).toBeEnabled();
  await page.locator('#telegramBotOpenDeepSeek').click();
  await expect(page.locator('#deepseekAiSettingsModal')).toBeVisible();
});
