const { spawn } = require('node:child_process');
const { resolveFfmpegCommand } = require('./ffmpeg');

const PCM_RATE = 16000;
const BYTES_PER_SECOND = PCM_RATE * 2;

class PcmError extends Error {
  constructor(code) {
    super(code);
    this.code = code;
  }
}

function pcmPart(pcm, detectSilence) {
  if (detectSilence && pcm.every(byte => !byte)) return { silent: true, duration: pcm.length / BYTES_PER_SECOND };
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

// FFmpeg writes only to stdout. Hold at most one PCM window plus one second
// of lookahead, and pause the decoder timeout while the consumer uploads.
async function* decodeWavParts({ filePath, buffer, signal, timeout, seconds, splitPoint, detectSilence = false }) {
  const partSize = seconds * BYTES_PER_SECOND;
  const decoder = spawn(resolveFfmpegCommand(), [
    '-nostdin', '-v', 'error', '-xerror', '-protocol_whitelist', buffer ? 'pipe' : 'file,pipe',
    '-i', buffer ? 'pipe:0' : filePath, '-map', '0:a:0', '-vn',
    '-ac', '1', '-ar', String(PCM_RATE), '-f', 's16le', 'pipe:1',
  ], { windowsHide: true, stdio: [buffer ? 'pipe' : 'ignore', 'pipe', 'ignore'] });
  let failure;
  const stop = () => decoder.kill();
  const closed = new Promise(resolve => {
    decoder.once('error', () => { failure = 'ffmpeg'; });
    decoder.once('close', resolve);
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
      decoder.stdin.on('error', () => {});
      decoder.stdin.end(buffer);
    }
    const pcm = Buffer.allocUnsafe(partSize + BYTES_PER_SECOND);
    let used = 0;
    for await (const chunk of decoder.stdout) {
      arm();
      for (let i = 0; i < chunk.length;) {
        const copied = chunk.copy(pcm, used, i);
        used += copied;
        i += copied;
        if (used === pcm.length) {
          const cut = splitPoint ? splitPoint(pcm) : partSize;
          clearTimeout(timer);
          yield pcmPart(pcm.subarray(0, cut), detectSilence);
          arm();
          pcm.copyWithin(0, cut, used);
          used -= cut;
        }
      }
    }
    const status = await closed;
    clearTimeout(timer);
    if (failure || status !== 0 || used % 2) throw new PcmError(failure || 'format');
    if (!used) throw new PcmError('silence');
    if (used > partSize) {
      const cut = splitPoint ? splitPoint(pcm.subarray(0, used)) : partSize;
      yield pcmPart(pcm.subarray(0, cut), detectSilence);
      yield pcmPart(pcm.subarray(cut, used), detectSilence);
    } else yield pcmPart(pcm.subarray(0, used), detectSilence);
  } finally {
    clearTimeout(timer);
    signal?.removeEventListener('abort', stop);
    if (decoder.exitCode === null) stop();
    await closed;
  }
}

module.exports = { decodeWavParts, PcmError, BYTES_PER_SECOND };
