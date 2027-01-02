(function () {
  'use strict';
  const live = window.BananzaLiveVoice;
  const { node, t, api, err } = live;
  const bridge = () => window.BananzaAppBridge;
  const base = '/api/admin/openai-voice-bots';
  const voiceGroups = [
    ['en', 'US', 'f', 'gleam coral sage shimmer delta'],
    ['en', 'US', 'm', 'meridian ash ballad echo verse cinder'],
    ['en', 'AU', 'm', 'ripple quartz'],
    ['en', 'AU', 'f', 'pearl'],
    ['en', 'GB', 'f', 'halo'],
    ['en', 'GB', 'm', 'vesper'],
    ['en', 'IE', 'f', 'willow'],
    ['en', 'IE', 'm', 'stone'],
    ['en', 'PH', 'm', 'beacon'],
    ['pt', 'BR', 'f', 'bossa'],
    ['pt', 'BR', 'm', 'tempo'],
    ['es', 'AR', 'f', 'calandria'],
    ['es', 'AR', 'm', 'compas hornero'],
    ['es', 'MX', 'f', 'luciernaga'],
    ['es', 'MX', 'm', 'destello'],
    ['de', 'DE', 'f', 'nuri juni'],
    ['de', 'DE', 'm', 'flitz'],
    ['fr', 'FR', 'f', 'brise'],
    ['fr', 'FR', 'm', 'sillage'],
    ['hi', 'IN', 'f', 'nira'],
    ['ja', 'JP', 'f', 'harema'],
    ['ja', 'JP', 'm', 'shida'],
    ['ko', 'KR', 'm', 'noeul'],
  ];
  const voiceInfo = (id) => voiceGroups.find((x) => x[3].split(' ').includes(id))?.slice(0, 3) || [];
  function makeInput(kind, value) {
    const el = node(kind === 'area' ? 'textarea' : Array.isArray(kind) ? 'select' : 'input');
    if (Array.isArray(kind)) {
      for (const x of kind) el.add(new Option(x || t('auto'), x));
    } else if (kind !== 'area') el.type = kind;
    if (kind !== 'checkbox') el.className = 'modal-input';
    if (kind === 'area') el.rows = 4;
    if (kind === 'checkbox') el.checked = !!value;
    else if (kind !== 'file') el.value = value ?? '';
    return el;
  }
  function button(key, handler, cls = 'weather-action-btn') {
    const b = node('button', cls, t(key));
    b.type = 'button';
    b.onclick = handler;
    return b;
  }
  function toggle(text, input) {
    const group = node('div', 'ai-bot-toggle-label');
    const label = node('label', 'toggle-switch');
    input.setAttribute('aria-label', text);
    label.append(input, node('span', 'toggle-slider'));
    group.append(node('span', '', text), label);
    return group;
  }
  function field(group, key, input, wide = false) {
    const label = input.type === 'checkbox' ? toggle(t(key), input) : node('label', 'ai-bot-field');
    if (input.type !== 'checkbox') label.append(node('span', '', t(key)), input);
    if (wide) label.classList.add('lv-wide');
    input.name = key;
    group.append(label);
    return input;
  }
  function section(parent, key) {
    const panel = node('details', 'ai-bot-panel');
    panel.open = key === 'voiceTab';
    const grid = node('div', 'ai-bot-grid');
    panel.append(node('summary', '', t(key)), grid);
    parent.append(panel);
    return grid;
  }
  function row(parent, ...children) {
    const r = node('div', 'ai-bot-actions lv-wide');
    r.append(...children);
    parent.append(r);
    return r;
  }
  async function ask(key, action) {
    if (await window.BananzaDialogs.confirm(t(key))) await action();
  }
  function details(key, ...content) {
    const box = document.getElementById('openAiVoiceDetailsModal');
    const body = box.querySelector('.modal-body');
    box.querySelector('h3').textContent = t(key);
    body.replaceChildren(...content);
    body.scrollTop = 0;
    bridge().registerManagedModal(box.id, { onAfterClose: () => body.replaceChildren() });
    bridge().openManagedModal(box.id, { replaceStack: false, opener: document.activeElement });
    return box;
  }
  let metadata;
  live.mountProfile = function (prefix, parent) {
    const host = document.getElementById(prefix + 'Voice');
    if (!host) return;
    host.dispose?.();
    const modal = host.closest('.modal');
    const status = node('div', 'ai-bot-status admin-action-status');
    status.setAttribute('role', 'status');
    const enabled = makeInput('checkbox', parent?.voice?.enabled);
    enabled.name = 'voiceEnabled';
    const sw = toggle(t('conversation'), enabled);
    const body = node('div', 'ai-bot-settings-block');
    host.replaceChildren(sw, status, body);
    let closed = false;
    let data,
      bot,
      dictation,
      fields = {},
      modelList = [];
    function stopRecord() {
      dictation?.abort();
      dictation = null;
    }
    function run(action) {
      return async (e) => {
        if (closed) return;
        const target = e?.currentTarget;
        if (target) target.disabled = true;
        status.classList.remove('is-success', 'is-error');
        status.textContent = t('loading');
        try {
          await action();
          if (status.textContent === t('loading')) status.textContent = '';
        } catch (error) {
          if (closed) return;
          status.classList.add('is-error');
          status.textContent = error.code === 'deepseek_asr' ? window.BananzaI18n.text(error.message) : err(error);
          status.scrollIntoView({ block: 'nearest' });
        } finally {
          if (target) target.disabled = false;
        }
      };
    }
    const observer = new MutationObserver(() => {
      if (modal.classList.contains('hidden')) {
        stopRecord();
        if (fields.tokens) fields.tokens.value = '';
      }
    });
    observer.observe(modal, { attributes: true, attributeFilter: ['class'] });
    host.dispose = () => {
      closed = true;
      observer.disconnect();
      stopRecord();
    };
    let ready;
    host.readVoice = async () => {
      if (enabled.checked && !fields.voice) {
        const loadError = await ready;
        // A replaced editor cancels the save. Undefined only skips the voice update.
        if (closed) return null;
        if (loadError) throw new Error(err(loadError));
      }
      if (!enabled.checked) return parent?.voice?.enabled ? { enabled: false } : undefined;
      if (!fields.voice) throw new Error(t('error'));
      try {
        const { config, tokens } = read();
        return { enabled: true, config, tokens };
      } catch (error) {
        throw new Error(err(error));
      }
    };
    async function renderVoice() {
      body.hidden = status.hidden = !enabled.checked;
      if (!enabled.checked) {
        stopRecord();
        return;
      }
      if (bot) return;
      status.textContent = t('loading');
      try {
        metadata ||= api(base).finally(() => { metadata = null; });
        data = await metadata;
        if (!closed && !bot) edit(parent?.voice?.config || data.defaults);
      } catch (error) {
        if (closed) return;
        enabled.checked = !!parent?.voice?.enabled;
        status.textContent = err(error);
        status.classList.add('is-error');
        return error;
      }
    }
    enabled.onchange = () => { ready = renderVoice(); };
    function stats(rows) {
      const filter = makeInput('search', '');
      filter.placeholder = t('filter');
      const list = node('div', 'ai-bot-settings-block');
      const box = details('stats', node('div', 'settings-hint', t('statusHelp')), filter, list);
      function render() {
        list.replaceChildren();
        const q = filter.value.toLowerCase();
        const visible = rows.filter((s) => (s.bot_name + ' ' + s.display_name).toLowerCase().includes(q));
        list.append(
          node(
            'p',
            '',
            t('totals', {
              minutes: (visible.reduce((a, s) => a + s.duration, 0) / 60).toFixed(1),
              cost: visible.reduce((a, s) => a + (s.cost || 0), 0).toFixed(4),
            })
          )
        );
        for (const s of visible) {
          const u = JSON.parse(s.usage || '{}');
          const line = node('div', 'ai-bot-panel lv-stat');
          line.append(
            node('strong', '', s.bot_name + ' · ' + s.display_name),
            node('small', '', new Date(s.started).toLocaleString() + ' · ' + t(s.state)),
            node(
              'span',
              '',
              t('usage', {
                seconds: u.seconds ?? s.duration,
                tokens: (u.input_tokens || 0) + (u.output_tokens || 0),
                calls: s.calls,
                cost: (s.cost || 0).toFixed(4),
              })
            )
          );
          if (!s.ended)
            line.append(
              button(
                'end',
                run(async () => {
                  await api(base + '/sessions/' + s.id + '/close', {});
                  bridge().closeManagedModal(box.id);
                }),
                'weather-action-btn lv-remove'
              )
            );
          list.append(line);
        }
      }
      filter.oninput = render;
      render();
    }
    function draftProfile() {
      const fieldValue = (suffix) => document.getElementById(prefix + suffix)?.value.trim();
      return {
        name: fieldValue('Name'),
        style: fieldValue('Style'),
        tone: fieldValue('Tone'),
        behavior_rules: fieldValue('Rules'),
        speech_patterns: fieldValue('Speech'),
        allow_document: !!document.getElementById(prefix + 'AllowDocument')?.checked,
        allow_image_generate: !!document.getElementById(prefix + 'AllowImageGenerate')?.checked,
      };
    }
    function get(key) {
      const field = fields[key];
      if (field.type === 'checkbox') return field.checked;
      if (field.type === 'number') return field.value === '' ? null : Number(field.value);
      return field.value.trim();
    }
    function read() {
      const config = Object.fromEntries(Object.keys(data.defaults).map((k) => [k, bot.config[k]]));
      for (const k of Object.keys(data.defaults)) if (fields[k]) config[k] = get(k);
      config.tools = data.tools.filter((k) => fields['tool_' + k].checked);
      let tokens;
      try {
        config.extraTools = JSON.parse(get('extraTools') || '[]');
        config.advanced = JSON.parse(get('advanced') || '{}');
        tokens = JSON.parse(get('tokens') || '{}');
      } catch {
        throw { code: 'json' };
      }
      return {
        id: parent?.id,
        name: document.getElementById(prefix + 'Name').value.trim(),
        color: parent?.avatar_color,
        config,
        tokens,
      };
    }
    function edit(current) {
      if (closed) return;
      stopRecord();
      status.classList.remove('is-success', 'is-error');
      const c = { ...data.defaults, ...current };
      bot = { config: c, hasCredentials: parent?.voice?.hasCredentials };
      fields = {};
      status.textContent = data.available ? '' : t('unavailable');
      const importer = makeInput('file');
      importer.accept = '.json';
      importer.className = 'hidden';
      importer.onchange = run(async () => {
        const file = importer.files[0];
        if (!file || file.size > 300000) throw { code: 'json' };
        const obj = JSON.parse(await file.text());
        if (obj.format !== 'bananza-live-1' || !Array.isArray(obj.config?.tools)) throw { code: 'json' };
        edit(obj.config);
      });
      const actions = node('div', 'ai-bot-actions');
      body.replaceChildren(actions, importer);
      const add = (parent, k, type = 'text', wide = false, value = c[k]) =>
        (fields[k] = field(parent, k, makeInput(type, value), wide));
      const p = section(body, 'generate');
      add(p, 'overall', 'area', true).maxLength = 32000;
      p.append(node('small', 'settings-hint lv-wide', t('costNote')));
      // These controls only apply to the current editor. They never enter a Live session or bot export.
      const targetField = makeInput([], '');
      targetField.setAttribute('aria-label', t('dictationTarget'));
      targetField.add(new Option(t('dictationOverall'), 'overall'));
      targetField.add(new Option(t('voicePrompt'), 'voicePrompt'));
      targetField.add(new Option(t('dictationInstructions'), 'instructions'));
      const provider = makeInput([], '');
      provider.setAttribute('aria-label', t('dictationProvider'));
      provider.add(new Option(t('dictationOpenAI'), 'openai'));
      const asr = (key) => window.BananzaI18n.t('deepseekAsr.' + key);
      provider.add(new Option(asr('label'), 'deepseek'));
      const hint = node('div', 'settings-hint lv-wide');
      const settings = node('button', 'weather-action-btn', asr('openAiSettings'));
      settings.type = 'button';
      settings.onclick = () => document.getElementById('settingsDeepSeekAiPanel')?.click();
      hint.append(node('span', '', asr('hint') + ' ' + asr(data.has_deepseek_key ? 'ready' : 'missing')), settings);
      provider.onchange = () => { hint.hidden = provider.value !== 'deepseek'; };
      provider.onchange();
      let finishRecording;
      function lockDictation(locked) {
        targetField.disabled = provider.disabled = settings.disabled = locked;
      }
      const dictate = button(
        'dictate',
        run(async () => {
          if (finishRecording) return finishRecording();
          const target = fields[targetField.value];
          const selected = provider.value;
          dictation = new AbortController();
          const { signal } = dictation;
          lockDictation(true);
          const chunks = [];
          let stream, rec, timer;
          const release = () => {
            clearTimeout(timer);
            signal.removeEventListener('abort', cancel);
            stream?.getTracks().forEach((track) => track.stop());
            finishRecording = null;
            dictate.textContent = t('dictate');
          };
          const cancel = () => {
            finishRecording?.();
            release();
          };
          try {
            stream = await navigator.mediaDevices.getUserMedia({ audio: true });
            if (signal.aborted) return;
            rec = new MediaRecorder(stream);
            rec.ondataavailable = (e) => chunks.push(e.data);
            rec.start();
          } finally {
            if (rec?.state !== 'recording') {
              release();
              lockDictation(false);
            }
          }
          rec.onstop = run(async () => {
            release();
            dictate.disabled = true;
            try {
              if (signal.aborted) return;
              const f = new FormData();
              const mime = rec.mimeType.split(';')[0];
              f.set('provider', selected);
              f.set('audio', new Blob(chunks, { type: mime }), mime === 'audio/mp4' ? 'prompt.mp4' : 'prompt.webm');
              const result = await api(base + '/dictate', f, 'POST', { signal });
              if (signal.aborted) return;
              const text = (target.value + ' ' + result.text).trim();
              if (target.maxLength > 0 && text.length > target.maxLength) throw { code: 'dictationLimit' };
              target.value = text;
              target.dispatchEvent(new Event('input', { bubbles: true }));
              target.closest('details').open = true;
              target.focus();
            } catch (error) {
              if (!signal.aborted) throw error;
            } finally {
              dictate.disabled = false;
              lockDictation(false);
            }
          });
          finishRecording = () => {
            if (rec.state === 'recording') rec.stop();
          };
          signal.addEventListener('abort', cancel, { once: true });
          dictate.textContent = t('stop');
          timer = setTimeout(finishRecording, 90000);
        })
      );
      row(p, targetField, provider, dictate);
      p.append(hint);
      const templates = makeInput([''], '');
      for (const id of ['helper', 'teacher', 'host']) templates.add(new Option(t(id), id));
      templates.options[0].textContent = t('templates');
      templates.onchange = () => {
        if (templates.value) fields.overall.value = t(templates.value + 'Prompt');
      };
      row(
        p,
        templates,
        button(
          'generateBtn',
          run(async () => {
            const target = fields;
            const result = await api(base + '/generate-prompts', {
              overall: get('overall'),
              backend: get('backend'),
            });
            if (target !== fields) return;
            fields.voicePrompt.value = result.voicePrompt;
            fields.instructions.value = result.instructions;
            voice.parentNode.open = true;
            voice.parentNode.scrollIntoView({ block: 'start' });
            status.textContent = t('review');
          })
        )
      );
      const voice = section(body, 'voiceTab');
      add(voice, 'model', ['gpt-live-1.1', 'gpt-live-1']);
      add(voice, 'language');
      add(voice, 'description', 'text', true);
      const voiceFilter = makeInput('search', '');
      voiceFilter.placeholder = t('voiceFilter');
      const voices = makeInput([], null);
      function filterVoices() {
        voices.replaceChildren(new Option(t('selectVoice'), ''));
        for (const id of data.voices) {
          const info = voiceInfo(id),
            text = [
              id,
              ...info.slice(0, 2),
              info[2] ? t(info[2]) : '',
              t('tone_' + id).startsWith('lv_') ? '' : t('tone_' + id),
            ]
              .filter(Boolean)
              .join(' · ');
          if (text.toLowerCase().includes(voiceFilter.value.toLowerCase())) voices.add(new Option(text, id));
        }
      }
      filterVoices();
      voiceFilter.oninput = filterVoices;
      voices.onchange = () => {
        if (voices.value) fields.voice.value = voices.value;
      };
      row(voice, voiceFilter, voices);
      add(voice, 'voice');
      voice.append(
        button(
          'preview',
          run(() => testCall(true))
        ),
        node('small', 'settings-hint lv-wide', t('voiceHint'))
      );
      add(voice, 'opening', 'text', true);
      add(voice, 'voicePrompt', 'area', true);
      for (const k of ['personality', 'emotion', 'pace', 'accent', 'interruptions']) add(voice, k);
      add(voice, 'standby', 'checkbox');
      add(voice, 'threshold', 'number').step = '0.05';
      add(voice, 'idle', 'number');
      voice.append(node('small', 'settings-hint lv-wide', t('wakeHint')));
      const custom = section(body, 'custom');
      const customName = field(custom, 'name', makeInput('text', ''));
      const language = field(custom, 'consentLanguage', makeInput('text', 'ru'));
      const prompt = field(custom, 'customPrompt', makeInput('area', ''), true);
      const recordingFile = field(custom, 'consent', makeInput('file'));
      const sample = field(custom, 'sample', makeInput('file'));
      recordingFile.accept = sample.accept = 'audio/*';
      const link = node('a', 'lv-wide', t('consentGuide'));
      link.href = 'https://developers.openai.com/api/docs/guides/custom-voices';
      link.target = '_blank';
      link.rel = 'noopener';
      custom.append(
        link,
        button('createVoice', () =>
          ask(
            'voiceConfirm',
            run(async () => {
              const f = new FormData();
              f.set('name', customName.value);
              f.set('language', language.value);
              if (prompt.value.trim()) f.set('prompt', prompt.value);
              else {
                f.set('recording', recordingFile.files[0]);
                f.set('sample', sample.files[0]);
              }
              const target = fields.voice;
              target.value = (await api(base + '/voices', f)).id;
              status.textContent = t('review');
            })
          )
        )
      );
      const backend = section(body, 'backendTab');
      const backendModel = add(backend, 'backend', [c.backend]);
      const refresh = button('models', run(loadModels));
      backend.append(refresh);
      const customModel = field(backend, 'customModel', makeInput('text', c.backend), true);
      customModel.parentElement.hidden = true;
      function rebuild() {
        const selected = backendModel.value;
        const models = new Set([c.backend, selected, ...modelList, 'gpt-6-luna', 'gpt-6-sol']);
        backendModel.replaceChildren(
          ...[...models].filter(Boolean).map((id) => new Option(id, id)),
          new Option(t('manualModel'), '')
        );
        backendModel.value = selected;
      }
      async function loadModels() {
        refresh.disabled = true;
        try {
          modelList = await api(base + '/models');
          if (!closed && backend.isConnected) rebuild();
        } finally {
          refresh.disabled = false;
        }
      }
      rebuild();
      backend.parentElement.addEventListener('toggle', () => {
        if (backend.parentElement.open && data.available && !modelList.length && !refresh.disabled) {
          loadModels().catch(() => {}); // Keep saved and manual choices available offline.
        }
      });
      add(backend, 'instructions', 'area', true);
      add(backend, 'effort', ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
      function syncEffort() {
        const hide = /^gpt-6/.test(get('backend'));
        fields.effort.querySelector('option[value=minimal]').disabled = hide;
        if (hide && fields.effort.value === 'minimal') fields.effort.value = 'medium';
      }
      backendModel.onchange = () => {
        const manual = !backendModel.value;
        customModel.parentElement.hidden = !manual;
        fields.backend = manual ? customModel : backendModel;
        if (manual) customModel.select();
        syncEffort();
      };
      customModel.oninput = syncEffort;
      syncEffort();
      add(backend, 'summary', ['', 'auto', 'concise', 'detailed']);
      add(backend, 'verbosity', ['', 'low', 'medium', 'high']);
      add(backend, 'tier', ['', 'auto', 'default', 'priority', 'flex', 'ultrafast']);
      add(backend, 'maxTokens', 'number');
      add(backend, 'parallel', 'checkbox');
      const tools = section(body, 'tools');
      for (const name of data.tools) add(tools, 'tool_' + name, 'checkbox', false, c.tools.includes(name));
      tools.append(node('small', 'settings-hint lv-wide', t('toolHint')));
      add(tools, 'fileSearch', 'text', true);
      add(tools, 'toolChoice', 'text', true);
      const extra = add(tools, 'extraTools', 'area', true, JSON.stringify(c.extraTools, null, 2));
      extra.spellcheck = false;
      const examples = {
        function: {
          type: 'function',
          name: 'lookup',
          description: t('lookup'),
          parameters: {
            type: 'object',
            properties: { query: { type: 'string' } },
            required: ['query'],
            additionalProperties: false,
          },
        },
        file_search: { type: 'file_search', vector_store_ids: ['vs_...'] },
        mcp: {
          type: 'mcp',
          server_label: 'docs',
          server_url: 'https://developers.openai.com/mcp',
          require_approval: 'always',
        },
        custom: { type: 'custom', name: 'consult', description: t('lookup') },
        image_generation: { type: 'image_generation', size: 'auto', quality: 'auto' },
      };
      const example = makeInput(Object.keys(examples), 'function');
      row(
        tools,
        example,
        button(
          'addTool',
          run(() => {
            const list = JSON.parse(extra.value || '[]');
            list.push(examples[example.value]);
            extra.value = JSON.stringify(list, null, 2);
          })
        )
      );
      add(tools, 'tokens', 'password', true, '').autocomplete = 'new-password';
      if (bot.hasCredentials) tools.append(node('small', 'settings-hint lv-wide', t('hasKeys')));
      add(tools, 'advanced', 'area', true, JSON.stringify(c.advanced, null, 2)).spellcheck = false;
      tools.append(
        node('small', 'settings-hint lv-wide', t('reasonHint')),
        button(
          'showCode',
          run(async () => {
            const payload = await api(base + '/configuration', { ...read().config, draft: draftProfile() });
            if (closed) return;
            const code = node('pre', 'lv-json', JSON.stringify(payload, null, 2));
            code.setAttribute('data-i18n-skip', '');
            details('showCode', code);
          })
        )
      );
      const limits = section(body, 'limits');
      for (const k of [
        'context',
        'minutes',
        'daily',
        'concurrent',
        'minutePrice',
        'standbyPrice',
        'inputPrice',
        'outputPrice',
      ]) {
        const el = add(limits, k, 'number');
        el.min = k === 'minutes' ? 1 : 0;
        if (k.endsWith('Price')) el.step = 'any';
      }
      limits.append(node('small', 'settings-hint lv-wide', t('priceHint')));
      function testCall(preview) {
        const { id, name, color, config } = read();
        live.show({ id, name: name || t('ai'), color, config, draft: draftProfile() }, { test: true, preview });
      }
      const test = button('test', run(() => testCall(false)));
      test.id = prefix + 'VoiceTest';
      actions.append(
        test,
        button(
          'export',
          run(async () => {
            const { name, color, config } = read();
            await api(base + '/configuration', config);
            const blob = new Blob(
              [JSON.stringify({ format: 'bananza-live-1', name, color, config }, null, 2)],
              { type: 'application/json' }
            );
            const a = node('a');
            a.href = URL.createObjectURL(blob);
            a.download = 'live-voice.json';
            a.click();
            setTimeout(() => URL.revokeObjectURL(a.href), 1000);
          })
        )
      );
      actions.append(
        button('import', () => importer.click()),
        button(
          'stats',
          run(async () => {
            const rows = await api(base + '/stats');
            if (!closed) stats(rows);
          })
        )
      );
    }
    ready = renderVoice();
  };
  live.readProfile = (prefix) => document.getElementById(prefix + 'Voice')?.readVoice?.();
})();
