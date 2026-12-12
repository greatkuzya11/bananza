const {test,expect}=require('./fixtures');
const {installMediaMocks,makeUser,createApiSession,loginViaUi,openExistingChat,getContext}=require('./helpers');

test('personal block controls disable private sending and can be reversed from settings',async({page},testInfo)=>{
  await installMediaMocks(page);
  const api=createApiSession(),user=makeUser('blocking');await api.register(user);
  const {data:chat}=await api.request('/api/chats/private',{method:'POST',json:{targetUserId:getContext().bobUserId}});
  const errors=[];page.on('pageerror',error=>errors.push(error.message));
  await loginViaUi(page,user);
  const row=page.locator(`#chatList [data-chat-id="${chat.id}"]`);
  await expect(row).toBeVisible();await row.dispatchEvent('contextmenu',{bubbles:true});
  await page.locator('#chatContextMenu [data-chat-action="personal-contact"]').click();
  await expect(page.locator('#personalContactAction')).toBeEnabled();
  await page.locator('#personalContactAction').click();
  await expect.poll(async()=>(await api.request('/api/blocks')).data.users.length).toBe(1);
  await page.locator('#personalContactModal .modal-close').click();
  await openExistingChat(page,getContext().bobUser.displayName);
  await expect(page.locator('#contactUnavailableNotice')).toBeVisible();
  await expect(page.locator('.input-area')).toHaveJSProperty('inert',true);
  await page.reload();
  await expect(page.locator('#chatTitle')).toContainText(getContext().bobUser.displayName);
  await expect(page.locator('.input-area')).toHaveJSProperty('inert',true);
  if(testInfo.project.name.includes('mobile'))await page.locator('#backBtn').click();
  await page.locator('#settingsBtn').click();await page.locator('#settingsBlockedUsersPanel').click();
  await page.locator(`#blockedUsersList [data-blocked-user-id="${getContext().bobUserId}"]`).click();
  await expect.poll(async()=>(await api.request('/api/blocks')).data.users.length).toBe(0);
  await expect(page.locator('#blockedUsersList button')).toHaveCount(0);
  expect(errors).toEqual([]);
});
