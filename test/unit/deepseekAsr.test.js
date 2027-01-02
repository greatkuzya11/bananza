const test = require('node:test');
const assert = require('node:assert/strict');
const fs = require('node:fs');
const os = require('node:os');
const path = require('node:path');
const { execFileSync } = require('node:child_process');
const { checkFfmpeg } = require('../../voice/ffmpeg');
const { transcribeAudio, testProviderModel } = require('../../voice/providers');
const { DEFAULT_VOICE_SETTINGS, getFallbackSettings } = require('../../voice/settings');
const { localizeAsrError } = require('../../voice/deepseekAsr');
const { wav } = require('../support/pcmWav');

const ffmpeg = checkFfmpeg();
const needsDecoder = { skip: !ffmpeg.available && 'FFmpeg unavailable' };
const settings = { ...DEFAULT_VOICE_SETTINGS, active_provider: 'deepseek' };
const context = { settings, getDeepSeekKey: () => 'fixture' };
const response = (text = 'test') => Response.json({ text, request_id: 'mock', duration_ms: 1000 });

function mockAsr(t, callback = () => response()) {
  const calls = [];
  t.mock.method(global, 'fetch', async (url, options) => {
    const file = options.body.get('file');
    const data = Buffer.from(await file.arrayBuffer());
    calls.push({ url, options, file, data });
    return callback(calls.length, url);
  });
  return calls;
}

test('DeepSeek accepts exactly 120 seconds and 8 MiB, uses only file, and reads the current key', async t => {
  const calls = mockAsr(t);
  const input = [wav(120 * 16000), wav((8388608 - 44) / 2, 44100)];
  let key = 'first';
  const ctx = { ...context, getDeepSeekKey: () => key };
  for (const buffer of input) {
    const result = await testProviderModel({ ...ctx, buffer });
    const { url, options, file, data } = calls.at(-1);
    assert.equal(url, 'https://api.deepseek.com/v1/tools/asr');
    assert.equal(options.method, 'POST');
    assert.equal(options.headers.Authorization, 'Bearer ' + key);
    assert.deepEqual([...options.body.keys()], ['file']);
    assert.equal(file.type, 'audio/wav');
    assert.ok(data.equals(buffer));
    assert.equal(result.provider, 'deepseek');
    assert.equal(result.model, 'deepseek-asr');
    key = 'second';
  }
  key = '';
  await assert.rejects(testProviderModel({ ...ctx, buffer: input[0] }), { code: 'missing' });
  assert.equal(calls.length, 2);
  assert.equal(getFallbackSettings({ ...settings, fallback_to_openai: true, fallback_model: 'deepseek-asr' }), null);
});

test('mono Ogg Opus passes through by content without transcoding', needsDecoder, async t => {
  const buffer = execFileSync(ffmpeg.command, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=d=1',
    '-c:a', 'libopus', '-f', 'ogg', 'pipe:1'], { windowsHide: true });
  const calls = mockAsr(t);
  await transcribeAudio({ ...context, buffer });
  assert.equal(calls.length, 1);
  assert.equal(calls[0].file.type, 'audio/ogg');
  assert.ok(calls[0].data.equals(buffer));
});

test('ordinary MP4 with trailing moov is decoded from memory without modifying the input', needsDecoder, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deepseek-fixture-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const file = path.join(dir, 'sample.mp4');
  // A normal (non-fragmented) MP4 needs seekable output. Let Node create the
  // fixture and pass the already open file as stdout to the bundled FFmpeg.
  const protocols = execFileSync(ffmpeg.command, ['-hide_banner', '-protocols'], { windowsHide: true, encoding: 'utf8' });
  const fd = /^\s*fd\s*$/m.test(protocols) ? fs.openSync(file, 'wx') : null;
  try {
    const output = fd === null ? [file] : ['-f', 'mp4', '-fd', '1', 'fd:'];
    execFileSync(ffmpeg.command, ['-loglevel', 'error', '-f', 'lavfi', '-i', 'sine=d=15',
      '-c:a', 'aac', ...output], { windowsHide: true, stdio: ['ignore', fd ?? 'ignore', 'pipe'] });
  } finally {
    if (fd !== null) fs.closeSync(fd);
  }
  const buffer = fs.readFileSync(file);
  fs.unlinkSync(file);
  assert.ok(buffer.indexOf('moov') > buffer.indexOf('mdat'));
  const copy = Buffer.from(buffer);
  const calls = mockAsr(t);
  const result = await transcribeAudio({ ...context, buffer });
  assert.ok(buffer.equals(copy));
  assert.equal(calls[0].file.type, 'audio/wav');
  assert.ok(Math.abs(result.segments[0].end_ms - 15000) < 100);
});

test('DeepSeek decodes oversize WAV, right-only stereo and audio longer than 120 s', needsDecoder, async t => {
  const calls = mockAsr(t);
  const stereo = wav(8000, 8000, 2);
  for (let i = 44; i < stereo.length; i += 4) stereo.writeInt16LE(0, i);
  for (const buffer of [stereo, wav((8388610 - 44) / 2, 48000), wav(120 * 16000 + 1)]) {
    await transcribeAudio({ ...context, buffer });
  }
  assert.equal(calls.length, 4);
  for (const { data } of calls) {
    assert.equal(data.readUInt16LE(22), 1);
    assert.equal(data.readUInt32LE(24), 16000);
    assert.ok(data.length <= 3840044);
    assert.ok(data.subarray(44).some(b => b !== 0));
  }
  assert.equal(calls[2].data.length + calls[3].data.length - 88, 3840002);
});

test('five minutes are cut at pauses, sequentially, with local offsets and no lost samples', needsDecoder, async t => {
  const buffer = wav(300 * 16000);
  buffer.fill(0, 44 + 115 * 32000, 44 + 116 * 32000);
  let outstanding = 0;
  let peak = 0;
  const calls = mockAsr(t, async n => {
    peak = Math.max(peak, ++outstanding);
    await new Promise(resolve => setImmediate(resolve));
    outstanding--;
    return response('p' + n);
  });
  const result = await transcribeAudio({ ...context, buffer });
  assert.equal(peak, 1);
  assert.equal(result.text, 'p1 p2 p3');
  assert.ok(result.segments[0].end_ms > 115000 && result.segments[0].end_ms < 116000);
  assert.equal(result.segments[1].start_ms, result.segments[0].end_ms);
  assert.equal(result.segments[2].end_ms, 300000);
  assert.ok(result.segments.every(s => s.approximate));
  assert.ok(Buffer.concat(calls.map(c => c.data.subarray(44))).equals(buffer.subarray(44)));
});

test('a silent lead-in keeps the original offset, while an empty ASR reply aborts the job', needsDecoder, async t => {
  const buffer = wav(300 * 16000);
  buffer.fill(0, 44, 44 + 125 * 32000);
  const calls = mockAsr(t, n => response(n === 4 ? '' : 'audio'));
  const result = await transcribeAudio({ ...context, buffer });
  assert.equal(calls.length, 2);
  assert.ok(result.segments[0].start_ms > 119000);
  assert.equal(result.segments.at(-1).end_ms, 300000);
  await assert.rejects(transcribeAudio({ ...context, buffer }), { code: 'silence' });
  assert.equal(calls.length, 4);
});

test('failed middle part discards partial text, retries original once, and tests never fall back', needsDecoder, async t => {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'deepseek-retry-'));
  t.after(() => fs.rmSync(dir, { recursive: true, force: true }));
  const filePath = path.join(dir, 'audio.wav');
  const input = wav(300 * 16000);
  fs.writeFileSync(filePath, input);
  const ctx = { ...context, filePath, apiKey: 'fixture', settings: { ...settings, fallback_to_openai: true,
    fallback_model: 'gpt-4o-transcribe' } };
  const calls = mockAsr(t, n => n === 1 ? response('discard') : n === 3 ? response('full') :
    new Response('private response', { status: 402 }));
  const result = await transcribeAudio(ctx);
  assert.equal(calls.length, 3);
  assert.equal(result.provider, 'openai');
  assert.equal(result.text, 'full');
  assert.ok(calls[2].data.equals(input));
  await assert.rejects(testProviderModel(ctx), { code: 'balance' });
  assert.equal(calls.length, 4);
  assert.deepEqual(fs.readdirSync(dir), ['audio.wav']);
});

test('DeepSeek is a distinct fallback for Grok, uses a fresh key and never runs after cancellation', async t => {
  const calls = mockAsr(t);
  const ctx = { ...context, buffer: wav(), settings: { ...settings, active_provider: 'grok',
    fallback_to_openai: true, fallback_model: 'deepseek-asr' } };
  const result = await transcribeAudio(ctx);
  assert.equal(result.provider, 'deepseek');
  assert.equal(calls.length, 1);
  await assert.rejects(transcribeAudio({ ...ctx, signal: AbortSignal.abort() }));
  assert.equal(calls.length, 1);
});

test('DeepSeek reports safe localized failures and never returns raw bodies or transport errors', async t => {
  let reply;
  t.mock.method(global, 'fetch', async () => reply());
  const check = async code => assert.rejects(transcribeAudio({ ...context, buffer: wav() }), error => {
    assert.equal(error.code, code);
    assert.doesNotMatch(error.message, /sensitive/);
    assert.match(localizeAsrError(error.message, 'ru'), /[а-я]/);
    return true;
  });
  for (const [status, code] of Object.entries({ 400: 'format', 401: 'auth', 402: 'balance', 408: 'upload',
    413: 'limit', 422: 'format', 429: 'rate', 500: 'unavailable', 503: 'busy', 504: 'timeout' })) {
    reply = () => new Response('sensitive', { status: Number(status) });
    await check(code);
  }
  reply = () => response(' ');
  await check('silence');
  reply = () => new Response('sensitive');
  await check('response');
  reply = () => Response.json({ text: 'sensitive' });
  await check('response');
  reply = () => { throw new Error('sensitive'); };
  await check('unavailable');
  reply = () => { throw new DOMException('sensitive', 'TimeoutError'); };
  await check('timeout');
});

test('empty data, silence, invalid WAV and missing FFmpeg never become successful requests', async t => {
  const calls = mockAsr(t);
  const original = process.env.BANANZA_FFMPEG_PATH;
  t.after(() => {
    if (original === undefined) delete process.env.BANANZA_FFMPEG_PATH;
    else process.env.BANANZA_FFMPEG_PATH = original;
  });
  for (const buffer of [Buffer.alloc(0), wav().fill(0, 44)]) {
    await assert.rejects(transcribeAudio({ ...context, buffer }), { code: 'silence' });
  }
  if (ffmpeg.available) await assert.rejects(transcribeAudio({ ...context, buffer: Buffer.from('fake.wav') }), { code: 'format' });
  process.env.BANANZA_FFMPEG_PATH = path.join(os.tmpdir(), 'missing-asr-ffmpeg');
  await assert.rejects(transcribeAudio({ ...context, buffer: wav(16000, 16000, 2) }), { code: 'ffmpeg' });
  assert.equal(calls.length, 0);
});

test('abort during conversion and upload closes FFmpeg without invoking fallback', needsDecoder, async t => {
  const controller = new AbortController();
  const calls = mockAsr(t, () => { controller.abort(); throw new Error('cancel'); });
  await assert.rejects(transcribeAudio({ ...context, signal: controller.signal, buffer: wav(300 * 16000),
    settings: { ...settings, fallback_to_openai: true, fallback_model: 'gpt-4o-transcribe' } }), { code: 'cancelled' });
  assert.equal(calls.length, 1);
});
