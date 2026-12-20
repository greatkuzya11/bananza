'use strict';

const path = require('node:path');
const fs = require('node:fs/promises');
const { randomUUID, createHash } = require('node:crypto');

function thumbnailPath(uploads, name) {
  const key = createHash('sha256').update(path.basename(name)).digest('hex');
  return path.join(uploads, 'thumbnails', key + '.webp');
}

const pending = new Map();
const queue = [];
let running = 0;

function pump() {
  while (running < 2 && queue.length) {
    running++;
    const { task, resolve, reject } = queue.shift();
    task().then(resolve, reject).finally(() => { running--; pump(); });
  }
}

let sharp;
async function generate(source, target) {
  if (!sharp) {
    sharp = require('sharp');
    // libvips' operation cache can keep deleted originals locked on Windows.
    if (process.platform === 'win32') sharp.cache(false);
  }
  const input = sharp(source, { limitInputPixels: 48000000 });
  const meta = await input.metadata();
  if (!['jpeg', 'png', 'webp', 'heif'].includes(meta.format) || meta.pages > 1
      || Math.max(meta.width, meta.height) <= 640) return null;
  await fs.mkdir(path.dirname(target), { recursive: true });
  const temp = target + '.' + randomUUID() + '.tmp';
  try {
    await input.rotate().resize(640, 640, { fit: 'inside', withoutEnlargement: true })
      .webp({ quality: 78 }).toFile(temp);
    await fs.rename(temp, target);
    return target;
  } finally {
    await fs.unlink(temp).catch(() => {});
  }
}

function getThumbnail(uploads, file) {
  if (!/^image\/(jpeg|png|webp|avif)$/i.test(file.mime_type) || file.size <= 32768) return Promise.resolve(null);
  const target = thumbnailPath(uploads, file.stored_name);
  if (!pending.has(target)) {
    const source = path.join(uploads, path.basename(file.stored_name));
    const work = fs.access(target).then(() => target, () => new Promise((resolve, reject) => {
      queue.push({ task: () => generate(source, target), resolve, reject });
      pump();
    })).finally(() => pending.delete(target));
    pending.set(target, work);
  }
  return pending.get(target);
}

async function removeThumbnail(uploads, name) {
  const target = thumbnailPath(uploads, name);
  await pending.get(target)?.catch(() => {});
  await fs.unlink(target).catch(() => {});
}

async function removeUploadAndThumbnail(uploads, storedName) {
  const name = path.basename(String(storedName || ''));
  if (!name) return;
  // Wait for any decoder holding the original to release its file handle.
  await removeThumbnail(uploads, name);
  await fs.unlink(path.join(uploads, name)).catch(() => {});
}

module.exports = { getThumbnail, removeThumbnail, removeUploadAndThumbnail };
