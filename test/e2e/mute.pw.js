const {test,expect}=require('./fixtures');
const {installMediaMocks,makeUser,createApiSession,loginViaUi}=require('./helpers');

test('mute dialog persists duration and preserves disabled sound across reload',async({page})=>{
  await installMediaMocks(page);
  const api=createApiSession(),user=makeUser('mute');await api.register(user);
  const {data:chat}=await api.request('/api/chats',{method:'POST',json:{name:'Mute test',type:'group',memberIds:[]}});
  await api.request(`/api/chats/${chat.id}/preferences`,{method:'PUT',json:{sounds_enabled:false}});
  await loginViaUi(page,user);
  const row=page.locator(`#chatList [data-chat-id="${chat.id}"]`);
  await expect(row).toBeVisible();await row.dispatchEvent('contextmenu',{bubbles:true});
  await page.locator('#chatContextMenu [data-chat-action="mute-chat"]').click();
  await expect(page.locator('#chatMuteModal')).toBeVisible();
  await page.locator('#chatMuteDuration').selectOption('hour');
  await page.locator('#chatMuteSave').click();
  await expect(page.locator('#chatMuteStatus')).toContainText(/Failed: 0|Не удалось: 0|Ошибок: 0/);
  let prefs=(await api.request(`/api/chats/${chat.id}/preferences`)).data.preferences;
  expect(prefs.muted).toBe(true);expect(prefs.sounds_enabled).toBe(false);
  await page.reload();await expect(row.locator('.chat-item-muted-indicator').first()).toBeVisible();
  await row.dispatchEvent('contextmenu',{bubbles:true});
  await page.locator('#chatContextMenu [data-chat-action="mute-chat"]').click();
  await page.locator('#chatMuteDuration').selectOption('off');await page.locator('#chatMuteSave').click();
  await expect.poll(async()=>(await api.request(`/api/chats/${chat.id}/preferences`)).data.preferences.mute_until).toBe(null);
  prefs=(await api.request(`/api/chats/${chat.id}/preferences`)).data.preferences;
  expect(prefs.sounds_enabled).toBe(false);expect(prefs.notify_enabled).toBe(true);
});
