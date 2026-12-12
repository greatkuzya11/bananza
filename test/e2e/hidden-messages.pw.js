const {test,expect}=require('./fixtures');
const {installMediaMocks,makeUser,createApiSession,loginViaUi,openExistingChat}=require('./helpers');

test('delete for me supports single and multiple messages, survives reload and never removes another member history',async({page})=>{
  await installMediaMocks(page);
  const api=createApiSession(),peer=createApiSession(),user=makeUser('hideui');await api.register(user);await peer.register(makeUser('hidepeer'));
  const {data:chat}=await api.request('/api/chats',{method:'POST',json:{name:'Hidden history',type:'group',memberIds:[peer.user.id]}});
  const messages=[];
  for(const text of ['Keep this','Hide single','Hide batch one','Hide batch two'])messages.push((await peer.request(`/api/chats/${chat.id}/messages`,{method:'POST',json:{text}})).data);
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await loginViaUi(page,user);await openExistingChat(page,'Hidden history');
  const row=id=>page.locator(`#messages [data-msg-id="${id}"]`);
  await row(messages[1].id).locator('.msg-text').click();
  await page.locator('.actions-floating-open .msg-hide-btn').click();
  await expect(page.locator('.app-dialog-message')).toContainText(/Other participants|остальных участников/);
  await page.locator('.app-dialog [type="submit"]').click();
  await expect(row(messages[1].id)).toHaveCount(0);
  for(const message of messages.slice(2)) {
    await row(message.id).locator('.msg-text').click();
    await page.locator('.actions-floating-open .msg-select-btn').click();
  }
  await expect(page.locator('#messageSelectionCount')).toContainText('2');
  await page.locator('#hideSelectedMessages').click();await page.locator('.app-dialog [type="submit"]').click();
  await expect(row(messages[2].id)).toHaveCount(0);await expect(row(messages[3].id)).toHaveCount(0);
  await expect(row(messages[0].id)).toBeVisible();await page.reload();await expect(row(messages[0].id)).toBeVisible();
  for(const message of messages.slice(1))await expect(row(message.id)).toHaveCount(0);
  const other=(await peer.request(`/api/chats/${chat.id}/messages`)).data.messages;
  for(const message of messages)expect(other.some(m=>m.id===message.id)).toBe(true);
  expect(errors).toEqual([]);
});

test('missed delete-for-me events reconcile cached history after offline reload',async({page,context})=>{
  await installMediaMocks(page);
  const api=createApiSession(),user=makeUser('hidesync');await api.register(user);
  const {data:chat}=await api.request('/api/chats',{method:'POST',json:{name:'Hidden recovery',type:'group',memberIds:[]}});
  const {data:message}=await api.request(`/api/chats/${chat.id}/messages`,{method:'POST',json:{text:'Cached before other device hides'}});
  await loginViaUi(page,user);await openExistingChat(page,'Hidden recovery');
  const row=page.locator(`#messages [data-msg-id="${message.id}"]`);await expect(row).toBeVisible();
  await expect.poll(async()=>page.evaluate(async id=>(await window.messageCache.readLatest(id)).length,chat.id)).toBeGreaterThan(0);
  await context.setOffline(true);
  await api.request(`/api/chats/${chat.id}/messages/hide`,{method:'POST',json:{messageIds:[message.id]}});
  await context.setOffline(false);await page.reload();
  await expect(page.locator('#chatTitle')).toContainText('Hidden recovery');await expect(row).toHaveCount(0);
  expect(await page.evaluate(id=>window.messageCache.isHidden(id),message.id)).toBe(true);
  const cached=await page.evaluate(async id=>window.messageCache.readLatest(id),chat.id);expect(cached.some(m=>m.id===message.id)).toBe(false);
});
