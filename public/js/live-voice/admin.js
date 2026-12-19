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
    const panel = node('div', 'ai-bot-panel');
    const grid = node('div', 'ai-bot-grid');
    panel.append(node('h4', '', t(key)), grid);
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
  function paintAvatar(badge, name, color, url) {
    badge.style.backgroundColor = color;
    badge.textContent = name.trim().slice(0, 1).toUpperCase() || '🎙';
    if (url) {
      const img = node('img', 'avatar-img');
      img.alt = '';
      img.src = url;
      badge.replaceChildren(img);
    }
  }
  async function open() {
    const d = document.getElementById('openAiVoiceBotsModal');
    const scroll = d.querySelector('.modal-body');
    const body = document.getElementById('openAiVoiceBotsBlock');
    const side = node('div', 'ai-bot-list');
    const status = node('div', 'ai-bot-status admin-action-status', t('loading'));
    status.setAttribute('role', 'status');
    let closed = false;
    let avatarUrl;
    function releaseAvatar() {
      if (avatarUrl) URL.revokeObjectURL(avatarUrl);
      avatarUrl = null;
    }
    let data,
      bot,
      rec,
      recording,
      fields = {},
      modelList = [];
    function stopRecord() {
      if (rec?.state === 'recording') rec.stop();
      recording?.getTracks().forEach((x) => x.stop());
      recording = null;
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
          status.textContent = err(error);
          status.scrollIntoView({ block: 'nearest' });
        } finally {
          if (target) target.disabled = false;
        }
      };
    }
    body.replaceChildren(status);
    scroll.scrollTop = 0;
    bridge().registerManagedModal(d.id, {
      onAfterClose() {
        closed = true;
        stopRecord();
        releaseAvatar();
        body.replaceChildren();
        live.refresh();
      },
    });
    bridge().openManagedModal(d.id, {
      replaceStack: false,
      opener: document.getElementById('openAiOpenVoiceBots'),
    });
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
    function fresh() {
      return {
        name: '',
        color: '#9472ef',
        enabled: true,
        global: false,
        chats: [],
        config: structuredClone(data.defaults),
      };
    }
    async function reload(id) {
      data = await api(base);
      edit(id === 0 ? fresh() : data.bots.find((b) => b.id === id) || data.bots[0] || fresh());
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
        id: bot.id,
        name: get('name'),
        color: get('color'),
        enabled: get('enabled'),
        global: get('global'),
        chats: [...body.querySelectorAll('[data-chat]:checked')].map((e) => Number(e.dataset.chat)),
        config,
        tokens,
      };
    }
    function edit(current) {
      if (closed) return;
      stopRecord();
      status.classList.remove('is-success', 'is-error');
      bot = current;
      fields = {};
      const c = bot.config;
      status.textContent = data.available ? '' : t('unavailable');
      releaseAvatar();
      side.replaceChildren();
      if (!data.bots.length) side.append(node('div', 'ai-bot-empty', t('empty')));
      for (const item of data.bots) {
        const selected = item.id === bot.id;
        const b = node('button', 'ai-bot-list-item' + (selected ? ' active' : ''));
        b.type = 'button';
        b.setAttribute('aria-pressed', String(selected));
        const main = node('span', 'ai-bot-list-main');
        const avatar = node('span', 'ai-bot-list-avatar');
        paintAvatar(avatar, item.name, item.color, item.avatar);
        const info = node('span', 'ai-bot-list-copy');
        info.append(
          node('strong', '', item.name),
          node('small', '', item.config.voice + ' · ' + t(item.enabled ? 'enabled' : 'disabled'))
        );
        main.append(avatar, info);
        b.append(main, node('span', 'ai-bot-list-model', item.config.model));
        b.onclick = () => edit(item);
        side.append(b);
      }
      const importer = makeInput('file');
      importer.accept = '.json';
      importer.className = 'hidden';
      importer.onchange = run(async () => {
        const file = importer.files[0];
        if (!file || file.size > 300000) throw { code: 'json' };
        const obj = JSON.parse(await file.text());
        if (obj.format !== 'bananza-live-1' || !Array.isArray(obj.config?.tools)) throw { code: 'json' };
        edit({
          ...fresh(),
          name: obj.name,
          color: obj.color,
          enabled: false,
          config: { ...data.defaults, ...obj.config },
        });
      });
      body.replaceChildren();
      scroll.scrollTop = 0;
      const panel = node('div', 'ai-bot-panel');
      const actions = node('div', 'ai-bot-actions');
      panel.append(node('h4', '', t('bots')), side, actions, importer, status);
      body.append(panel);
      const add = (parent, k, type = 'text', wide = false, value = c[k]) =>
        (fields[k] = field(parent, k, makeInput(type, value), wide));
      const basic = node('div', 'ai-bot-grid');
      const avatar = makeInput('file');
      fields.avatar = avatar;
      avatar.accept = 'image/jpeg,image/png,image/webp';
      avatar.className = 'hidden';
      const avatarRow = node('div', 'ai-bot-avatar-row');
      const wrap = node('div', 'avatar-upload-wrap ai-bot-avatar-wrap');
      const badge = node('div', 'avatar-large');
      const change = button('avatarChange', () => avatar.click(), 'avatar-upload-label');
      change.setAttribute('aria-label', t('avatarChange'));
      change.title = t('avatarChange');
      change.replaceChildren(node('span', 'lv-camera'));
      wrap.append(badge, change, avatar);
      const copy = node('div', 'ai-bot-avatar-copy');
      copy.append(node('strong', '', t('avatar')), node('span', '', t('avatarHint')));
      avatarRow.append(wrap, copy);
      panel.append(avatarRow, basic);
      add(basic, 'name', 'text', false, bot.name).maxLength = 50;
      add(basic, 'color', 'color', false, bot.color);
      const previewAvatar = () => paintAvatar(badge, get('name'), get('color'), avatarUrl || bot.avatar);
      fields.name.oninput = fields.color.oninput = previewAvatar;
      avatar.onchange = () => {
        releaseAvatar();
        if (avatar.files[0]) avatarUrl = URL.createObjectURL(avatar.files[0]);
        previewAvatar();
      };
      previewAvatar();
      add(basic, 'description', 'text', true);
      add(basic, 'enabled', 'checkbox', false, bot.enabled);
      add(basic, 'global', 'checkbox', false, bot.global);
      const access = node('div', 'lv-wide');
      const chats = node('div', 'lv-chat-access');
      const find = makeInput('search', '');
      find.placeholder = t('selectChat');
      find.setAttribute('aria-label', t('selectChat'));
      for (const item of data.chats) {
        const check = makeInput('checkbox', bot.chats.includes(item.id));
        check.dataset.chat = item.id;
        chats.append(toggle(item.participants || item.name || '#' + item.id, check));
      }
      find.oninput = () => {
        const q = find.value.toLowerCase();
        for (const chat of chats.children) chat.hidden = !chat.textContent.toLowerCase().includes(q);
      };
      access.append(find, chats);
      basic.append(access);
      (fields.global.onchange = () => (access.hidden = fields.global.checked))();
      const p = section(body, 'generate');
      add(p, 'overall', 'area', true).maxLength = 32000;
      p.append(node('small', 'settings-hint lv-wide', t('costNote')));
      const dictate = button(
        'dictate',
        run(async () => {
          if (rec?.state === 'recording') {
            stopRecord();
            return;
          }
          const target = fields.overall;
          recording = await navigator.mediaDevices.getUserMedia({ audio: true });
          if (closed || target !== fields.overall) {
            stopRecord();
            return;
          }
          const chunks = [];
          try {
            rec = new MediaRecorder(recording);
          } catch (error) {
            stopRecord();
            throw error;
          }
          const currentRec = rec;
          rec.ondataavailable = (e) => chunks.push(e.data);
          rec.onstop = run(async () => {
            if (target !== fields.overall || closed) return;
            dictate.textContent = t('dictate');
            const f = new FormData(),
              mime = currentRec.mimeType.split(';')[0];
            f.set(
              'audio',
              new Blob(chunks, { type: mime }),
              mime === 'audio/mp4' ? 'prompt.mp4' : 'prompt.webm'
            );
            target.value = (target.value + ' ' + (await api(base + '/dictate', f)).text)
              .trim()
              .slice(0, 32000);
          });
          try {
            rec.start();
          } catch (error) {
            stopRecord();
            throw error;
          }
          dictate.textContent = t('stop');
          setTimeout(() => {
            if (rec === currentRec) stopRecord();
          }, 90000);
        })
      );
      const templates = makeInput([''], '');
      for (const id of ['helper', 'teacher', 'host']) templates.add(new Option(t(id), id));
      templates.options[0].textContent = t('templates');
      templates.onchange = () => {
        if (templates.value) fields.overall.value = t(templates.value + 'Prompt');
      };
      row(
        p,
        templates,
        dictate,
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
            voice.parentNode.scrollIntoView({ block: 'start' });
            status.textContent = t('review');
          })
        )
      );
      const voice = section(body, 'voiceTab');
      add(voice, 'model', ['gpt-live-1.1', 'gpt-live-1']);
      add(voice, 'language');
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
      const backendModel = add(backend, 'backend');
      const options = node('datalist');
      options.id = 'lv-models';
      const rebuild = () =>
        options.replaceChildren(
          ...[...new Set([c.backend, ...modelList, 'gpt-6-luna', 'gpt-6-sol'])].map((m) => new Option(m, m))
        );
      rebuild();
      backendModel.setAttribute('list', options.id);
      backend.append(
        options,
        button(
          'models',
          run(async () => {
            modelList = await api(base + '/models');
            rebuild();
            backendModel.focus();
          })
        )
      );
      add(backend, 'instructions', 'area', true);
      add(backend, 'effort', ['', 'none', 'minimal', 'low', 'medium', 'high', 'xhigh']);
      (backendModel.oninput = () => {
        const hide = /^gpt-6/.test(backendModel.value);
        fields.effort.querySelector('option[value=minimal]').disabled = hide;
        if (hide && fields.effort.value === 'minimal') fields.effort.value = 'medium';
      })();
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
            const payload = await api(base + '/configuration', read().config);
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
        live.show({ id, name: name || t('ai'), color, config }, { test: true, preview });
      }
      const save = button(
        'save',
        run(async () => {
          const payload = read(),
            avatar = fields.avatar.files[0];
          if (!payload.name) {
            fields.name.focus();
            throw { code: 'invalid' };
          }
          const editing = bot;
          const saved = await api(
            base + (payload.id ? '/' + payload.id : ''),
            payload,
            payload.id ? 'PUT' : 'POST'
          );
          editing.id = saved.id;
          if (avatar) {
            const f = new FormData();
            f.set('avatar', avatar);
            await api(base + '/' + saved.id + '/avatar', f);
          }
          if (closed || editing !== bot) return;
          await reload(saved.id);
          live.refresh();
          status.textContent = t('saved');
          status.classList.add('is-success');
        }),
        'btn-primary'
      );
      save.id = 'openAiVoiceBotSave';
      const create = button('new', () => edit(fresh()));
      create.id = 'openAiVoiceBotCreateNew';
      const test = button(
        'test',
        run(() => testCall(false))
      );
      test.id = 'openAiVoiceBotTest';
      actions.append(
        create,
        save,
        test,
        button(
          'duplicate',
          run(() => {
            const copy = read();
            edit({
              ...copy,
              id: null,
              enabled: false,
              global: false,
              chats: [],
              tokens: {},
              name: copy.name.slice(0, 40) + ' ' + t('copyName'),
            });
          })
        ),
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
      if (bot.id)
        row(
          body,
          button(
            'remove',
            () =>
              ask(
                'deleteConfirm',
                run(async () => {
                  await api(base + '/' + bot.id, null, 'DELETE');
                  await reload();
                  live.refresh();
                })
              ),
            'weather-action-btn lv-remove'
          )
        );
      body.append(button('save', () => save.click(), 'btn-primary'));
    }
    await run(() => reload())();
  }
  document.getElementById('openAiOpenVoiceBots').onclick = open;
})();
