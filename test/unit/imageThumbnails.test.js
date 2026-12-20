const { test } = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs/promises');
const os = require('node:os');
const path = require('node:path');
const sharp = require('sharp');
const { getThumbnail, removeThumbnail, removeUploadAndThumbnail } = require('../../imageThumbnails');

test('concurrent thumbnail jobs share one file, regenerate after restore and clean up on deletion', async t => {
  const uploads = await fs.mkdtemp(path.join(os.tmpdir(), 'bananza-thumbs-'));
  t.after(() => fs.rm(uploads, { recursive: true, force: true }));
  const name = 'orientation.jpg';
  const source = path.join(uploads, name);
  const { size } = await sharp({ create: { width: 2048, height: 3072, channels: 3, background: '#0099cc' } })
    .jpeg().toFile(source);
  const file = { mime_type: 'image/jpeg', size, stored_name: name };
  assert.ok(size > 32768);
  const job = getThumbnail(uploads, file);
  assert.equal(getThumbnail(uploads, file), job);
  const target = await job;
  const original = await fs.readFile(source);
  const thumb = await fs.readFile(target);
  assert.deepEqual(await fs.readdir(path.dirname(target)), [path.basename(target)]);
  await removeThumbnail(uploads, name);
  await assert.rejects(fs.access(target), { code: 'ENOENT' });
  assert.equal(await getThumbnail(uploads, file), target);
  assert.deepEqual(await fs.readFile(target), thumb);
  assert.deepEqual(await fs.readFile(source), original);
  await removeThumbnail(uploads, name);
  const inFlight = getThumbnail(uploads, file);
  await removeUploadAndThumbnail(uploads, name);
  await inFlight;
  await assert.rejects(fs.access(source), { code: 'ENOENT' });
  assert.deepEqual(await fs.readdir(path.dirname(target)), []);
});

test('unsupported or broken images leave no partial files', async t => {
  const uploads = await fs.mkdtemp(path.join(os.tmpdir(), 'bananza-thumbs-'));
  t.after(() => fs.rm(uploads, { recursive: true, force: true }));
  const file = { mime_type: 'image/gif', size: 100000, stored_name: 'invalid' };
  await fs.writeFile(path.join(uploads, file.stored_name), Buffer.alloc(file.size));
  assert.equal(await getThumbnail(uploads, file), null);
  await assert.rejects(getThumbnail(uploads, { ...file, mime_type: 'image/jpeg' }));
  assert.deepEqual(await fs.readdir(uploads), ['invalid']);
});
