const test = require('node:test');
const assert = require('node:assert/strict');
const { defaults, voices } = require('../../ai/live/config');
const { createAppDom, installAppBridge, loadBrowserScripts } = require('../support/domHarness');

for (const language of ['ru', 'en']) {
  test('GPT-Live editor keeps dictation separate from session settings (' + language + ')', async (t) => {
    const dom = createAppDom();
    const { window } = dom;
    const { document } = window;
    t.after(() => window.close());
    window.localStorage.setItem('bananza.uiLanguage', language);
    window.BananzaLiveVoice = {};
    window.MediaRecorder.prototype.mimeType = 'audio/webm;codecs=opus';
    const sent = [];
    let reject = false;
    installAppBridge(dom, {
      async api(url, opts) {
        if (url.endsWith('/dictate')) {
          sent.push(opts.body);
          if (reject) throw Object.assign(new Error('DeepSeek rejected the API key.'), { code: 'deepseek_asr' });
          return { text: 'Sample' };
        }
        return { defaults, voices, available: true, has_deepseek_key: false, tools: defaults.tools };
      },
    });
    loadBrowserScripts(dom, ['public/js/i18n.js', 'public/js/live-voice/chat.js', 'public/js/live-voice/admin.js']);
    const host = document.getElementById('aiBotVoice');
    const modal = host.closest('.modal');
    modal.classList.remove('hidden');
    const live = window.BananzaLiveVoice;
    live.mountProfile('aiBot', { voice: { enabled: true, config: defaults } });
    await live.readProfile('aiBot');
    const section = host.querySelector('[name=overall]').closest('details');
    section.open = true;
    const [target, provider] = section.querySelectorAll('select');
    const button = provider.parentNode.querySelector('button');
    const hint = section.querySelector('div.settings-hint');
    const tick = () => new Promise(resolve => setImmediate(resolve));
    const record = async () => {
      await button.onclick();
      assert.equal(provider.disabled, true);
      assert.equal(target.disabled, true);
      await button.onclick();
      await tick();
      assert.equal(provider.disabled, false);
    };
    assert.equal(provider.value, 'openai');
    assert.ok(hint.hidden);
    await record();
    assert.equal(sent[0].get('provider'), 'openai');
    assert.equal(host.querySelector('[name=overall]').value, 'Sample');
    provider.value = 'deepseek';
    provider.onchange();
    assert.ok(!hint.hidden);
    assert.match(hint.textContent, language === 'ru' ? /не настроен/ : /key is missing/);
    let opened = false;
    document.getElementById('settingsDeepSeekAiPanel').onclick = () => { opened = true; };
    hint.querySelector('button').click();
    assert.ok(opened);
    target.value = 'instructions';
    const field = host.querySelector('[name=instructions]');
    field.value = 'Existing';
    await record();
    assert.equal(sent[1].get('provider'), 'deepseek');
    assert.equal(sent[1].get('audio').type, 'audio/webm');
    assert.equal(field.value, 'Existing Sample');
    assert.equal(host.querySelector('[name=overall]').value, 'Sample');
    const { config } = await live.readProfile('aiBot');
    assert.equal(config.model, defaults.model);
    assert.ok(!JSON.stringify(config).includes('deepseek'));
    reject = true;
    await record();
    assert.equal(field.value, 'Existing Sample');
    assert.match(host.querySelector('[role=status]').textContent, language === 'ru' ? /отклонил ключ/ : /rejected the API key/);
    await button.onclick();
    modal.classList.add('hidden');
    await tick();
    assert.equal(sent.length, 3);
    host.dispose();
  });
}
