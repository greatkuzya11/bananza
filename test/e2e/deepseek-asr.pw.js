const { test, expect } = require('./fixtures');
const { getContext, loginViaUi, createApiSession } = require('./helpers');

test('administrator tests a DeepSeek draft, saves it, reopens it and follows the shared key link', async ({ page }) => {
  const { adminUser } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  await api.request('/api/admin/deepseek-ai-bots/settings', {
    method: 'PUT', json: { deepseek_api_key: 'fixture-asr' },
  });
  await api.request('/api/admin/voice-settings', {
    method: 'PUT', json: { active_provider: 'vosk', fallback_to_openai: false },
  });
  await loginViaUi(page, adminUser);
  const open = async () => {
    await page.locator('#settingsBtn').click();
    await page.locator('#settingsVoicePanel').click();
    await expect(page.locator('#voiceAdminModal')).toBeVisible();
  };
  await open();
  const select = page.locator('#voiceActiveProvider');
  await select.selectOption('deepseek');
  await expect(page.locator('#voiceDeepSeekKeyState')).toContainText('Общий ключ DeepSeek настроен');
  await expect(page.locator('#voiceProviderDeepSeek')).toContainText('120');
  await expect(page.locator('#voiceGrokLanguage')).toBeHidden();
  await page.locator('#voiceTestModelBtn').click();
  await expect(page.locator('#voiceLastTest')).toContainText('DeepSeek test transcript');
  await expect(select).toHaveValue('deepseek');
  await Promise.all([
    page.waitForResponse(r => r.url().endsWith('/api/admin/voice-settings') && r.request().method() === 'PUT'),
    page.locator('#voiceSaveSettingsBtn').click(),
  ]);
  await page.reload();
  await open();
  await expect(select).toHaveValue('deepseek');
  await expect(page.locator('#voiceLastTest')).toContainText('deepseek-asr');
  await page.locator('#voiceDeepSeekSettings').click();
  await expect(page.locator('#deepseekAiSettingsModal')).toBeVisible();
});
