const fs = require('node:fs/promises');
const { spawn } = require('node:child_process');
const { resolveFfmpegCommand } = require('./ffmpeg');
const { asrErrors } = require('../public/js/i18n');

const MAX_BYTES = 8 * 1024 * 1024;
const MAX_SECONDS = 120;
const PCM_RATE = 16000;
const BYTES_PER_SECOND = PCM_RATE * 2;
const PART_SIZE = Math.min(MAX_BYTES - 44, MAX_SECONDS * BYTES_PER_SECOND);
const WAV_RATES = new Set([8000, 16000, 22050, 24000, 32000, 44100, 48000]);

class DeepSeekAsrError extends Error {
  constructor(code) {
    super(asrErrors[code][0]);
    this.name = 'DeepSeekAsrError';
    this.code = code;
  }
}

function localizeAsrError(message, language) {
  const match = Object.values(asrErrors).find(([en]) => en === message);
  return match ? match[language === 'ru' ? 1 : 0] : message;
}

function wavDuration(data) {
  if (data.length < 44 || data.toString('latin1', 0, 4) !== 'RIFF' ||
      data.toString('latin1', 8, 12) !== 'WAVE' || data.readUInt32LE(4) !== data.length - 8) return 0;
  let rate = 0;
  let samples = 0;
  for (let offset = 12; offset < data.length;) {
    if (offset + 8 > data.length) return 0;
    const type = data.toString('latin1', offset, offset + 4);
    const size = data.readUInt32LE(offset + 4);
    offset += 8;
    if (offset + size + (size % 2) > data.length) return 0;
    if (type === 'fmt ') {
      if (rate || size < 16 || data.readUInt16LE(offset) !== 1 || data.readUInt16LE(offset + 2) !== 1 ||
          data.readUInt16LE(offset + 12) !== 2 || data.readUInt16LE(offset + 14) !== 16) return 0;
      rate = data.readUInt32LE(offset + 4);
      if (!WAV_RATES.has(rate) || data.readUInt32LE(offset + 8) !== rate * 2) return 0;
    } else if (type === 'data') {
      if (!rate || samples || size % 2) return 0;
      if (!size) throw new DeepSeekAsrError('silence');
      samples = size / 2;
      if (data.subarray(offset, offset + size).every(byte => !byte)) throw new DeepSeekAsrError('silence');
    }
    offset += size + (size % 2);
  }
  return samples ? samples / rate : 0;
}

// Verify page checksums before relying on OpusHead and granule positions.
const oggCrcTable = Uint32Array.from({ length: 256 }, (_, value) => {
  let crc = value << 24;
  for (let bit = 0; bit < 8; bit++) crc = (crc << 1) ^ (crc < 0 ? 0x04c11db7 : 0);
  return crc;
});

function validPage(data, pos, end) {
  let crc = 0;
  for (let i = pos; i < end; i++) {
    const byte = i >= pos + 22 && i < pos + 26 ? 0 : data[i];
    crc = (crc << 8) ^ oggCrcTable[(crc >>> 24) ^ byte];
  }
  return (crc >>> 0) === data.readUInt32LE(pos + 22);
}

// Only pass through a single complete mono Opus stream. Chained, multiplexed
// or incomplete containers need decoding before their duration can be trusted.
function oggDuration(data) {
  let serial, preSkip, last = 0, page = 0;
  for (let pos = 0; pos + 27 <= data.length; page++) {
    if (data.toString('latin1', pos, pos + 4) !== 'OggS' || data[pos + 4] !== 0 ||
        data.readUInt32LE(pos + 18) !== page) return 0;
    const flags = data[pos + 5];
    const count = data[pos + 26];
    const start = pos + 27 + count;
    if (start > data.length) return 0;
    let end = start;
    for (let i = pos + 27; i < start; i++) end += data[i];
    if (end > data.length || !validPage(data, pos, end)) return 0;
    if (!page) {
      if (flags !== 2 || end - start !== 19 || data.toString('latin1', start, start + 8) !== 'OpusHead' ||
          data[start + 8] !== 1 || data[start + 9] !== 1 || data[start + 18] !== 0) return 0;
      serial = data.readUInt32LE(pos + 14);
      preSkip = data.readUInt16LE(start + 10);
    } else if ((flags & 2) || serial !== data.readUInt32LE(pos + 14)) return 0;
    if (page === 1 && data.toString('latin1', start, start + 8) !== 'OpusTags') return 0;
    const granule = Number(data.readBigInt64LE(pos + 6));
    if (granule < last || !Number.isSafeInteger(granule)) return 0;
    last = granule;
    if (flags & 4) return page >= 2 && end === data.length && last > preSkip ? (last - preSkip) / 48000 : 0;
    pos = end;
  }
  return 0;
}

function pcmPart(pcm) {
  if (pcm.every(byte => !byte)) return { silent: true, duration: pcm.length / BYTES_PER_SECOND };
  const bytes = Buffer.allocUnsafe(pcm.length + 44);
  bytes.write('RIFF', 0);
  bytes.writeUInt32LE(bytes.length - 8, 4);
  bytes.write('WAVEfmt ', 8);
  bytes.writeUInt32LE(16, 16);
  bytes.writeUInt16LE(1, 20);
  bytes.writeUInt16LE(1, 22);
  bytes.writeUInt32LE(PCM_RATE, 24);
  bytes.writeUInt32LE(BYTES_PER_SECOND, 28);
  bytes.writeUInt16LE(2, 32);
  bytes.writeUInt16LE(16, 34);
  bytes.write('data', 36);
  bytes.writeUInt32LE(pcm.length, 40);
  pcm.copy(bytes, 44);
  return { bytes, format: 'wav', duration: pcm.length / BYTES_PER_SECOND };
}

// Prefer a quiet 100 ms window near the boundary and avoid a tiny final part.
function splitPoint(pcm) {
  const windowSize = BYTES_PER_SECOND / 10;
  const limit = Math.min(PART_SIZE, pcm.length - BYTES_PER_SECOND);
  for (let end = limit; end >= PART_SIZE - 10 * BYTES_PER_SECOND; end -= windowSize) {
    let peak = 0;
    for (let i = end - windowSize; i < end && peak < 256; i += 2) {
      peak = Math.max(peak, Math.abs(pcm.readInt16LE(i)));
    }
    if (peak < 256) return end - windowSize / 2;
  }
  return limit;
}

// A pipe cannot seek back to the audio if the MP4 sample table comes last.
// Move that table ahead of mdat and adjust its absolute chunk offsets in a
// private copy. Fragmented MediaRecorder MP4 already has moov at the front.
function streamableMp4(input) {
  if (input.toString('latin1', 4, 8) !== 'ftyp') return input;
  function* boxes(bytes, from, to) {
    for (let i = from; i + 8 <= to;) {
      const size = bytes.readUInt32BE(i);
      if (size < 8 || i + size > to) return;
      yield { type: bytes.toString('latin1', i + 4, i + 8), start: i, end: i + size };
      i += size;
    }
  }
  let media;
  for (const box of boxes(input, 0, input.length)) {
    if (box.type === 'mdat') media ??= box.start;
    if (box.type !== 'moov') continue;
    if (!media) return input;
    const table = Buffer.from(input.subarray(box.start, box.end));
    const containers = ['moov', 'trak', 'mdia', 'minf', 'stbl'];
    function shiftOffsets(start, end, depth) {
      for (const item of boxes(table, start, end)) {
        if (depth < containers.length && item.type === containers[depth]) {
          shiftOffsets(item.start + 8, item.end, depth + 1);
        } else if (depth === containers.length && ['stco', 'co64'].includes(item.type)) {
          const stride = item.type === 'stco' ? 4 : 8;
          const count = table.readUInt32BE(item.start + 12);
          if (item.start + 16 + count * stride !== item.end) throw new DeepSeekAsrError('format');
          for (let i = item.start + 16; i < item.end; i += stride) {
            const pos = stride === 4 ? table.readUInt32BE(i) : Number(table.readBigUInt64BE(i));
            if (pos < media || pos >= box.start) continue;
            if (stride === 4) table.writeUInt32BE(pos + table.length, i);
            else table.writeBigUInt64BE(BigInt(pos + table.length), i);
          }
        }
      }
    }
    shiftOffsets(0, table.length, 0);
    return Buffer.concat([input.subarray(0, media), table, input.subarray(media, box.start), input.subarray(box.end)]);
  }
  return input;
}

async function* convertParts({ filePath, buffer, signal }, timeout) {
  const input = buffer && streamableMp4(buffer);
  const process = spawn(resolveFfmpegCommand(), [
    '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', buffer ? 'pipe' : 'file,pipe',
    '-i', buffer ? 'pipe:0' : filePath, '-map', '0:a:0', '-vn',
    '-ac', '1', '-ar', String(PCM_RATE), '-f', 's16le', 'pipe:1',
  ], { windowsHide: true, stdio: [buffer ? 'pipe' : 'ignore', 'pipe', 'ignore'] });
  let failure;
  const stop = () => process.kill();
  const closed = new Promise(resolve => {
    process.once('error', () => { failure = 'ffmpeg'; });
    process.once('close', resolve);
  });
  signal?.addEventListener('abort', stop, { once: true });
  let timer;
  const arm = () => {
    clearTimeout(timer);
    timer = setTimeout(() => { failure = 'timeout'; stop(); }, timeout);
  };
  try {
    arm();
    if (buffer) {
      // Early decoder exit can close the pipe before the write completes.
      process.stdin.on('error', () => {});
      process.stdin.end(input);
    }
    const pcm = Buffer.allocUnsafe(PART_SIZE + BYTES_PER_SECOND);
    let used = 0;
    for await (const chunk of process.stdout) {
      arm();
      for (let i = 0; i < chunk.length;) {
        const copied = chunk.copy(pcm, used, i);
        used += copied;
        i += copied;
        if (used === pcm.length) {
          const cut = splitPoint(pcm);
          clearTimeout(timer);
          yield pcmPart(pcm.subarray(0, cut));
          arm();
          pcm.copyWithin(0, cut, used);
          used -= cut;
        }
      }
    }
    const status = await closed;
    clearTimeout(timer);
    if (failure || status !== 0 || used % 2) throw new DeepSeekAsrError(failure || 'format');
    if (!used) throw new DeepSeekAsrError('silence');
    if (used > PART_SIZE) {
      const cut = splitPoint(pcm.subarray(0, used));
      yield pcmPart(pcm.subarray(0, cut));
      yield pcmPart(pcm.subarray(cut, used));
    } else yield pcmPart(pcm.subarray(0, used));
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    if (process.exitCode === null) stop();
    await closed;
  }
}

async function* audioParts(ctx, timeout) {
  const size = ctx.buffer ? ctx.buffer.length : (await fs.stat(ctx.filePath)).size;
  if (!size) throw new DeepSeekAsrError('silence');
  if (size <= MAX_BYTES) {
    const bytes = ctx.buffer || await fs.readFile(ctx.filePath, { signal: ctx.signal });
    const wav = wavDuration(bytes);
    const duration = wav || oggDuration(bytes);
    if (duration && duration <= MAX_SECONDS) {
      yield { bytes, format: wav ? 'wav' : 'ogg', duration };
      return;
    }
  }
  if (ctx.signal?.aborted) throw new DeepSeekAsrError('cancelled');
  yield* convertParts(ctx, timeout);
}

const STATUS_ERRORS = {
  400: 'format', 401: 'auth', 402: 'balance', 403: 'auth', 408: 'upload',
  413: 'limit', 422: 'format', 429: 'rate', 503: 'busy', 504: 'timeout',
};

async function recognizePart({ bytes, duration, format }, key, timeout, signal) {
  if (bytes.length > MAX_BYTES || duration > MAX_SECONDS) throw new DeepSeekAsrError('limit');
  const body = new FormData();
  body.append('file', new Blob([bytes], { type: 'audio/' + format }), 'audio.' + format);
  const deadline = AbortSignal.timeout(timeout);
  try {
    const response = await fetch('https://api.deepseek.com/v1/tools/asr', {
      method: 'POST', redirect: 'error', headers: { Authorization: 'Bearer ' + key }, body,
      signal: signal ? AbortSignal.any([signal, deadline]) : deadline,
    });
    if (!response.ok) {
      await response.body?.cancel().catch(() => {});
      throw new DeepSeekAsrError(STATUS_ERRORS[response.status] || 'unavailable');
    }
    const data = await response.json();
    if (typeof data?.text !== 'string' || typeof data.request_id !== 'string' || !data.request_id.trim() ||
        !Number.isSafeInteger(data.duration_ms) || data.duration_ms < 0) throw new DeepSeekAsrError('response');
    if (!data.text.trim()) throw new DeepSeekAsrError('silence');
    return data.text.trim();
  } catch (error) {
    if (error instanceof DeepSeekAsrError) throw error;
    if (deadline.aborted || error.name === 'TimeoutError') throw new DeepSeekAsrError('timeout');
    throw new DeepSeekAsrError(error instanceof SyntaxError ? 'response' : 'unavailable');
  }
}

async function transcribeWithDeepSeek(ctx) {
  const { getDeepSeekKey, settings, signal } = ctx;
  const timeout = Math.min(600000, Math.max(1, Number(settings?.transcription_timeout_ms) || 60000));
  const segments = [];
  let elapsed = 0;
  try {
    if (signal?.aborted) throw new DeepSeekAsrError('cancelled');
    if (!getDeepSeekKey?.()) throw new DeepSeekAsrError('missing');
    for await (const part of audioParts(ctx, timeout)) {
      if (signal?.aborted) throw new DeepSeekAsrError('cancelled');
      const start_ms = Math.round(elapsed);
      elapsed += part.duration * 1000;
      // Only verified digital silence may be skipped. An empty service result
      // for any other part must fail the entire job.
      if (part.silent) continue;
      const key = getDeepSeekKey();
      if (!key) throw new DeepSeekAsrError('missing');
      const text = await recognizePart(part, key, timeout, signal);
      segments.push({ text, start_ms, end_ms: Math.round(elapsed), approximate: true });
    }
    if (signal?.aborted) throw new DeepSeekAsrError('cancelled');
    if (!segments.length) throw new DeepSeekAsrError('silence');
    return { provider: 'deepseek', model: 'deepseek-asr', text: segments.map(s => s.text).join(' '), segments };
  } catch (error) {
    if (signal?.aborted) throw new DeepSeekAsrError('cancelled');
    if (error instanceof DeepSeekAsrError) throw error;
    throw new DeepSeekAsrError('format');
  }
}

module.exports = { transcribeWithDeepSeek, localizeAsrError };
