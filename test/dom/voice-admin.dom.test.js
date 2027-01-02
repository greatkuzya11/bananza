const test = require('node:test');
const assert = require('node:assert/strict');

const {
  createAppDom,
  installAppBridge,
  loadBrowserScript,
} = require('../support/domHarness');
const {
  DEFAULT_VOICE_SETTINGS,
  VOICE_SETTINGS_OPTIONS,
} = require('../../voice/settings');

function waitTick() {
  return new Promise((resolve) => setTimeout(resolve, 0));
}

test('voice admin switches to Whisper and saves its selected model', async () => {
  const dom = createAppDom();
  let savedBody = null;
  let settings = {
    ...DEFAULT_VOICE_SETTINGS,
    has_openai_key: false,
    masked_openai_key: '',
    has_grok_key: false,
    masked_grok_key: '',
  };

  installAppBridge(dom, {
    t: (key) => key,
    tx: (text) => text,
    applyLocalizedDom() {},
    async api(url, options = {}) {
      if (url === '/api/features') {
        return {
          voice_notes_enabled: true,
          auto_transcribe_on_send: false,
          voice_note_ui_mode: 'compact',
        };
      }
      if (url === '/api/admin/voice-settings' && options.method === 'PUT') {
        savedBody = options.body;
        settings = { ...settings, ...options.body };
        return {
          settings,
          options: VOICE_SETTINGS_OPTIONS,
          contextConvertBots: [],
          publicSettings: {
            voice_notes_enabled: settings.voice_notes_enabled,
            auto_transcribe_on_send: settings.auto_transcribe_on_send,
            voice_note_ui_mode: settings.voice_note_ui_mode,
          },
        };
      }
      if (url === '/api/admin/voice-settings') {
        return {
          settings,
          options: VOICE_SETTINGS_OPTIONS,
          contextConvertBots: [],
        };
      }
      return {};
    },
  });

  loadBrowserScript(dom, 'public/js/voice.js');
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  await waitTick();

  dom.window.document.getElementById('settingsVoicePanel').click();
  await waitTick();
  await waitTick();

  const providerSelect = dom.window.document.getElementById('voiceActiveProvider');
  const modelSelect = dom.window.document.getElementById('voiceWhisperModel');
  assert.ok([...providerSelect.options].some((option) => option.value === 'whisper'));
  assert.deepEqual([...modelSelect.options].map((option) => option.value), [
    'ggml-tiny.bin',
    'ggml-tiny-q5_1.bin',
    'ggml-base.bin',
    'ggml-base-q5_1.bin',
  ]);

  providerSelect.value = 'whisper';
  providerSelect.dispatchEvent(new dom.window.Event('change', { bubbles: true }));
  assert.equal(dom.window.document.getElementById('voiceProviderWhisper').classList.contains('hidden'), false);
  assert.equal(dom.window.document.getElementById('voiceProviderVosk').classList.contains('hidden'), true);

  modelSelect.value = 'ggml-tiny-q5_1.bin';
  modelSelect.dispatchEvent(new dom.window.Event('change'));
  const toggle = dom.window.document.getElementById('voiceFallbackToggle');
  const fallback = dom.window.document.getElementById('voiceFallbackModel');
  assert.ok(fallback.parentElement.classList.contains('hidden'));
  toggle.click();
  assert.equal(fallback.parentElement.classList.contains('hidden'), false);
  assert.ok(![...fallback.options].some((item) => item.value === modelSelect.value));
  fallback.value = 'ggml-base.bin';
  modelSelect.value = 'ggml-base.bin';
  modelSelect.dispatchEvent(new dom.window.Event('change'));
  assert.notEqual(fallback.value, modelSelect.value);
  modelSelect.value = 'ggml-tiny-q5_1.bin';
  modelSelect.dispatchEvent(new dom.window.Event('change'));
  fallback.value = 'gpt-4o-transcribe';
  dom.window.document.getElementById('voiceWhisperModelsDir').value = '/opt/bananza/voice/models';
  dom.window.document.getElementById('voiceSaveSettingsBtn').click();
  await waitTick();
  await waitTick();

  assert.equal(savedBody.active_provider, 'whisper');
  assert.equal(savedBody.fallback_to_openai, true);
  assert.equal(savedBody.fallback_model, 'gpt-4o-transcribe');
  assert.equal(fallback.value, savedBody.fallback_model);
  toggle.click();
  assert.ok(fallback.disabled);
  assert.equal(savedBody.whisper_model, 'ggml-tiny-q5_1.bin');
  assert.equal(savedBody.whisper_models_dir, '/opt/bananza/voice/models');
});

test('DeepSeek voice draft keeps the fixed model separate from Grok, including fallback and key state', async t => {
  const dom = createAppDom();
  t.after(() => dom.window.close());
  const settings = { ...DEFAULT_VOICE_SETTINGS, active_provider: 'grok', fallback_to_openai: true,
    fallback_model: 'deepseek-asr', has_deepseek_key: false };
  let tested;
  loadBrowserScript(dom, 'public/js/i18n.js');
  installAppBridge(dom, {
    t: dom.window.BananzaI18n.t, tx: dom.window.BananzaI18n.text,
    async api(url, options) {
      if (url === '/api/admin/voice-settings/test-model') {
        tested = options.body;
        return { ok: false, settings, result: { status: 'error' }, error: 'DeepSeek API key is missing in AI settings.' };
      }
      return { options: VOICE_SETTINGS_OPTIONS, settings };
    },
  });
  loadBrowserScript(dom, 'public/js/voice.js');
  dom.window.document.dispatchEvent(new dom.window.Event('DOMContentLoaded'));
  const get = id => dom.window.document.getElementById(id);
  get('settingsVoicePanel').click();
  await waitTick();
  const fallback = get('voiceFallbackModel');
  assert.equal(fallback.value, 'deepseek-asr');
  assert.match(get('voiceDeepSeekKeyState').textContent, /не настроен/);
  const select = get('voiceActiveProvider');
  select.value = 'deepseek';
  select.dispatchEvent(new dom.window.Event('change'));
  assert.ok(![...fallback.options].some(o => o.value === 'deepseek-asr'));
  assert.ok([...fallback.options].some(o => o.value === 'speech-to-text'));
  assert.ok(get('voiceProviderGrok').classList.contains('hidden'));
  assert.equal(get('voiceProviderDeepSeek').querySelector('input,select'), null);
  get('voiceTestModelBtn').click();
  await waitTick();
  assert.equal(tested.active_provider, 'deepseek');
  assert.equal(select.value, 'deepseek');
  assert.equal(tested.deepseek_api_key, undefined);
  assert.match(get('voiceLastTest').textContent, /нет ключа DeepSeek/);
  dom.window.BananzaI18n.setLanguage('en');
  assert.equal(dom.window.BananzaI18n.t('deepseekAsr.label'), 'DeepSeek ASR');
  assert.match(dom.window.BananzaI18n.t('deepseekAsr.hint'), /120 seconds and 8 MiB/);
});
