const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAppDom,
  loadBrowserScript,
} = require('../support/domHarness');

test('messageCache stores latest messages and supports patch/delete flow', async () => {
  const dom = createAppDom();
  loadBrowserScript(dom, 'public/js/messageCache.js');

  const cache = dom.window.messageCache;
  assert.ok(cache);

  assert.equal(await cache.init(17), true);
  await cache.upsertMessage({ id: 10, chat_id: 4, text: 'First' });
  await cache.upsertMessage({ id: 11, chat_id: 4, text: 'Second' });

  const latest = await cache.readLatest(4, { limit: 10 });
  assert.deepEqual(Array.from(latest, (item) => item.id), [10, 11]);

  await cache.patchMessage(4, 11, { text: 'Second patched', edited: true });
  const around = await cache.readAround(4, 11, { limit: 5 });
  assert.equal(around.find((item) => item.id === 11).text, 'Second patched');

  await cache.deleteMessage(4, 10);
  const afterDelete = await cache.readLatest(4, { limit: 10 });
  assert.deepEqual(Array.from(afterDelete, (item) => item.id), [11]);
});

test('messageCache persists pages and outbox records', async () => {
  const dom = createAppDom();
  loadBrowserScript(dom, 'public/js/messageCache.js');

  const cache = dom.window.messageCache;
  await cache.init(22);
  await cache.writePage(9, {
    direction: 'before',
    cursor: 50,
    messages: [
      { id: 48, chat_id: 9, text: 'Older 1' },
      { id: 49, chat_id: 9, text: 'Older 2' },
    ],
    hasMoreBefore: true,
    hasMoreAfter: false,
  });

  const page = await cache.readPage(9, 'before', 50);
  assert.equal(page.complete, true);
  assert.deepEqual(Array.from(page.messages, (item) => item.id), [48, 49]);
  assert.equal(page.hasMoreBefore, true);

  await cache.upsertOutboxItem({
    chatId: 9,
    clientId: 'local-1',
    text: 'Pending',
    status: 'pending',
  });
  const outbox = await cache.readOutbox(9);
  assert.equal(outbox.length, 1);
  assert.equal(outbox[0].clientId, 'local-1');
});

test('messageCache preserves media playback completion inside chat meta', async () => {
  const dom = createAppDom();
  loadBrowserScript(dom, 'public/js/messageCache.js');

  const cache = dom.window.messageCache;
  const normalizeMetaMap = (value) => JSON.parse(JSON.stringify(value || null));
  await cache.init(31);

  await cache.writeChatMeta(6, {
    mediaPlaybackCompleted: {
      'voice-note-audio:11': 111,
      'video-note-video:12': 222,
    },
  });

  let meta = await cache.readChatMeta(6);
  assert.deepEqual(normalizeMetaMap(meta.mediaPlaybackCompleted), {
    'voice-note-audio:11': 111,
    'video-note-video:12': 222,
  });

  await cache.writeChatMeta(6, {
    minId: 10,
    maxId: 20,
    hasMoreBefore: false,
  });

  meta = await cache.readChatMeta(6);
  assert.deepEqual(normalizeMetaMap(meta.mediaPlaybackCompleted), {
    'voice-note-audio:11': 111,
    'video-note-video:12': 222,
  });

  await cache.writeChatMeta(6, {
    mediaPlaybackCompleted: {
      'video-note-video:12': 222,
    },
  });

  meta = await cache.readChatMeta(6);
  assert.deepEqual(normalizeMetaMap(meta.mediaPlaybackCompleted), {
    'video-note-video:12': 222,
  });

  await cache.writeChatMeta(6, {
    replaceRange: true,
    minId: 20,
    maxId: 40,
  });

  meta = await cache.readChatMeta(6);
  assert.deepEqual(normalizeMetaMap(meta.mediaPlaybackCompleted), {
    'video-note-video:12': 222,
  });
});

test('asset prefetch shares avatar requests and leaves private media to the browser', async () => {
  const dom = createAppDom();
  const fetched = [];
  Object.defineProperty(dom.window.navigator, 'serviceWorker', { value: { controller: {} } });
  dom.window.fetch = async url => {
    fetched.push(String(url));
    return new dom.window.Response('avatar', { status: 200 });
  };
  loadBrowserScript(dom, 'public/js/messageCache.js');
  const urls = ['/uploads/image-a/preview', '/uploads/photo/thumb', '/uploads/avatars/a.jpg',
    '/uploads/voice-a/preview', 'https://example.test/uploads/image-b/preview', '/uploads/file.bin'];
  await Promise.all([dom.window.cacheAssets(urls), dom.window.cacheAssets(urls)]);
  assert.deepEqual(fetched, [dom.window.location.origin + '/uploads/avatars/a.jpg']);
  dom.window.close();
});

test('media page cache preserves a mixed album whose first attachment is a document', async () => {
  const dom = createAppDom();
  try {
    loadBrowserScript(dom, 'public/js/messageCache.js');
    const cache = dom.window.messageCache;
    await cache.init(43);
    const message = { id: 40, chat_id: 9, file_type: 'document', attachments: [
      { file_id: 3, file_type: 'document' }, { file_id: 4, file_type: 'image' },
    ] };
    await cache.writeMediaPage(9, { direction: 'before', cursor: 50, media: [message], hasMoreBefore: false });
    const page = await cache.readMediaPage(9, 'before', 50);
    assert.equal(page.media.length, 1);
    assert.deepEqual(Array.from(page.media[0].attachments, file => file.file_id), [3, 4]);
  } finally { dom.window.close(); }
});
