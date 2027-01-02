const { test, expect } = require('./fixtures');
const { getContext, loginViaUi, createApiSession } = require('./helpers');

test('call and video note admins inherit and save DeepSeek ASR settings', async ({ page }) => {
  const { adminUser } = getContext();
  const api = createApiSession();
  await api.login(adminUser);
  await api.request('/api/admin/deepseek-ai-bots/settings', {
    method: 'PUT', json: { deepseek_api_key: 'test-media-asr' },
  });
  await api.request('/api/admin/voice-settings', {
    method: 'PUT', json: { active_provider: 'deepseek', fallback_to_openai: false },
  });
  await loginViaUi(page, adminUser);
  for (const [section, preset, choice, save, path, key, button] of [
    ['Call', 'callTranscriptionPreset', 'deepseek:per_user', 'callSaveBtn', 'call-settings', 'callDeepSeekKeyState', 'callDeepSeekSettings'],
    ['VideoNote', 'videoNoteTranscriptionProvider', 'deepseek', 'videoNoteSaveSettingsBtn', 'video-note-settings', 'videoNoteDeepSeekKeyState', 'videoNoteDeepSeekSettings'],
  ]) {
    const open = async () => {
      await page.locator('#settingsBtn').click();
      await page.locator(`#settings${section}Panel`).click();
      await expect(page.locator(`#${key}`)).toContainText('Общий ключ DeepSeek настроен');
    };
    await open();
    const select = page.locator(`#${preset}`);
    if (section === 'VideoNote') await page.locator('#videoNoteTranscriptionMode').selectOption('auto');
    await select.selectOption(section === 'Call' ? 'voice:hybrid' : 'voice');
    await expect(page.locator(`#${key}`)).toBeVisible();
    await select.selectOption(choice);
    await Promise.all([
      page.waitForResponse((response) => response.url().endsWith(`/api/admin/${path}`) && response.request().method() === 'PUT'),
      page.locator(`#${save}`).click(),
    ]);
    await page.reload();
    await open();
    await expect(select).toHaveValue(choice);
    await page.locator(`#${button}`).click();
    await expect(page.locator('#deepseekAiSettingsModal')).toBeVisible();
    await page.reload();
  }
});
