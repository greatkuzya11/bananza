const { test, expect } = require('./fixtures');
const { createApiSession, getContext, installMediaMocks, makeUser, openPrivateChat, registerViaUi } = require('./helpers');

test('return from another chat via push reuses the photo without transferring it again', async ({ page }, testInfo) => {
  test.skip(!testInfo.project.name.includes('mobile'), 'mobile-only regression');
  await installMediaMocks(page);
  const { bobUser, adminUser } = getContext();
  await registerViaUi(page, makeUser('pwphotocache'));
  await openPrivateChat(page, bobUser.displayName);
  await page.waitForFunction(() => window.BananzaAppBridge?.isReady);
  const id = await page.evaluate(() => window.BananzaAppBridge.getCurrentChatId());
  const bob = createApiSession();
  await bob.login(bobUser);
  const body = await require('sharp')(require('node:crypto').randomBytes(1024 * 768 * 3),
    { raw: { width: 1024, height: 768, channels: 3 } }).jpeg().toBuffer();
  const file = await bob.uploadFile({ filename: 'cache-photo.jpg', mimeType: 'image/jpeg', body });
  await bob.request(`/api/chats/${id}/messages`, { method: 'POST', json: { fileIds: [file.id] } });
  const image = page.locator('#messages img.msg-image[alt="cache-photo.jpg"]');
  await expect(image).toBeVisible();
  const url = await image.evaluate(async img => { await img.decode(); return img.src; });
  expect(url).toMatch(/\/thumb$/);
  // Keep the native HTTP cache enabled. Playwright routing would disable it.
  const transfers = () => page.evaluate(src => performance.getEntriesByName(src)
    .filter(entry => entry.transferSize > 0).length, url);
  await expect.poll(transfers).toBe(1);
  await page.locator('#backBtn').click();
  await openPrivateChat(page, adminUser.displayName);
  await expect(image).toHaveCount(0);
  await page.evaluate(chatId => window.BananzaAppBridge.openChatFromPush(chatId), id);
  await expect(image).toBeVisible();
  await expect.poll(() => page.evaluate(() => window.BananzaAppBridge.__testing.openChatState().chatOpenInProgress)).toBe(false);
  expect(await image.evaluate(async img => { await img.decode(); return img.src; })).toBe(url);
  expect(await transfers()).toBe(1);
  expect(await page.evaluate(src => performance.getEntriesByName(src).length, url.replace(/\/thumb$/, '/preview'))).toBe(0);
});
