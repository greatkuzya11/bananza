const { test, expect } = require('./fixtures');
const { getContext, loginViaUi, openExistingChat } = require('./helpers');

test('chat settings keep separate universal bot modes across messages and reload', async ({ page }) => {
  const base = { is_ai_bot: true, bot_kind: 'universal', allow_text: true, allow_image_generate: true };
  await page.route('**/mention-targets', route => route.fulfill({ json: { targets: [
    { ...base, bot_id: 91, token: 'alpha', bot_provider: 'openai', allow_document: true },
    { ...base, bot_id: 92, token: 'beta', bot_provider: 'grok' },
    { ...base, bot_id: 93, token: 'gamma', bot_provider: 'openai', bot_kind: 'text' },
  ] } }));
  await loginViaUi(page, getContext().adminUser);
  await openExistingChat(page, 'General');
  const openSettings = async () => {
    await expect(page.locator('#chatTitle')).toContainText('General');
    await page.locator('#chatInfoBtn').click();
    await page.locator('#chatSettingsActionBtn').click();
  };
  await openSettings();
  const cards = page.locator('#chatInfoModal .composer-ai-override');
  await expect(cards).toHaveCount(2);
  const alpha = cards.filter({ hasText: '@alpha' });
  const beta = cards.filter({ hasText: '@beta' });
  await alpha.locator('[name=mode]').selectOption('document');
  await alpha.locator('[name=format]').selectOption('txt');
  await expect(beta.locator('[value=document]')).toHaveCount(0);
  await beta.locator('[name=mode]').selectOption('text');
  await page.reload();
  await openSettings();
  await expect(alpha.locator('[name=mode]')).toHaveValue('document');
  await expect(alpha.locator('[name=format]')).toHaveValue('txt');
  await expect(beta.locator('[name=mode]')).toHaveValue('text');
  await page.locator('#chatInfoModal .modal-close').click();
  for (const [token, mode, format] of [['alpha', 'document', 'txt'], ['beta', 'text', null]]) {
    await page.locator('#msgInput').fill(`@${token} hello`);
    await expect(page.locator('.input-area .composer-ai-override')).toHaveCount(0);
    const sent = page.waitForRequest(r => r.method() === 'POST' && /\/chats\/\d+\/messages$/.test(r.url()));
    await page.locator('#sendBtn').click();
    expect((await sent).postDataJSON()).toMatchObject({ ai_response_mode_hint: mode, ai_document_format_hint: format });
  }
});
