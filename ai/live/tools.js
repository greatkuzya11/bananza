'use strict';
const path = require('node:path');
const fs = require('node:fs/promises');
const { check, actions } = require('./config');
const { randomUUID } = require('node:crypto');

function addFile(s, name, buffer) {
  check(
    !s.sealed && s.artifacts.length < 10 && buffer?.length && buffer.length + s.bytes <= 24 * 1024 * 1024,
    'too_large'
  );
  s.bytes += buffer.length;
  s.artifacts.push({
    name: path
      .basename(name)
      .replace(/[<>:"/\\|?*\x00-\x1f]/g, '_')
      .slice(-150),
    buffer,
  });
}
function usage(s, u) {
  if (!u) return;
  for (const key of ['input_tokens', 'output_tokens'])
    s.usage[key] = (s.usage[key] || 0) + (Number(u[key]) || 0);
}
// Only citations and explicitly marked, caller-facing lines go to the call UI.
// Keep this list append-only so the status poll can request just the new entries.
function highlightLink(s, url, title) {
  if (typeof url !== 'string' || url.length > 4096 || !/^https?:\/\/[^\s]+$/i.test(url)) return;
  if (!URL.canParse(url) || s.highlights.some(row => row.url === url)) return;
  const parsed = new URL(url);
  if (parsed.username || parsed.password || s.highlights.filter(row => row.url).length >= 30) return;
  s.highlights.push({ url, title: typeof title === 'string' ? title.trim().slice(0, 180) : '' });
}
function collectHighlights(s, item) {
  if (item?.type !== 'message' || (item.role && item.role !== 'assistant')) return;
  for (const part of item.content || []) {
    for (const a of part.annotations || []) {
      if (a.type === 'url_citation') highlightLink(s, a.url, a.title);
    }
    if (part.type !== 'output_text' || typeof part.text !== 'string') continue;
    for (const line of part.text.split('\n')) {
      const marked = line.trim();
      if (!marked.startsWith('📌')) continue;
      const text = marked.slice('📌'.length).trim();
      const link = text.match(/^\[([^\]]+)\]\((https?:\/\/\S+)\)$/i);
      if (link) highlightLink(s, link[2], link[1]);
      else if (/^https?:\/\//i.test(text)) highlightLink(s, text);
      else if (
        text && text.length <= 350 &&
        !s.highlights.some(row => row.text === text) &&
        s.highlights.filter(row => row.text).length < 30
      ) {
        s.highlights.push({ text });
      }
    }
  }
}
function createTools(services, store) {
  const { db, messageActions, canChat, hiddenMessages } = services;
  function actorFor(s) {
    check(!s.done && !s.closing && store.allowed(s), 'denied', 403);
    return db.prepare('SELECT id,display_name,username,is_admin FROM users WHERE id=?').get(s.userId);
  }
  async function run(s, name, args) {
    const actor = actorFor(s),
      chatId = s.chat,
      messageId = Number(args.messageId);
    check(!s.test && s.bot.config.tools.includes(name), 'denied', 403);
    check(store.canUseTool(s.bot, name), 'denied', 403);
    if ('messageId' in args) {
      check(
        Number.isSafeInteger(messageId) &&
          db
            .prepare('SELECT 1 FROM messages WHERE chat_id=? AND id=? AND NOT is_deleted')
            .get(chatId, messageId) &&
          !hiddenMessages.isHidden(s.userId, messageId),
        'denied',
        403
      );
    }
    switch (name) {
      case 'read_chat':
        return store.history(s, Math.min(100, Math.max(1, args.limit)));
      case 'search_chat':
        return store.history(s, 25, args.query.slice(0, 100));
      case 'weather': {
        const get = async (url) => (await fetch(url, { signal: AbortSignal.timeout(8000) })).json();
        const city = (
          await get(
            'https://geocoding-api.open-meteo.com/v1/search?count=1&name=' + encodeURIComponent(args.city)
          )
        ).results?.[0];
        check(city);
        const forecast = await get(
          'https://api.open-meteo.com/v1/forecast?latitude=' +
            city.latitude +
            '&longitude=' +
            city.longitude +
            '&current=temperature_2m,weather_code,wind_speed_10m,is_day&timezone=auto'
        );
        return { city: city.name, country: city.country, ...forecast.current, units: forecast.current_units };
      }
      case 'read_attachment': {
        const f = services.attachments().get(messageId)[args.index];
        check(f && f.file_size <= 8 * 1024 * 1024 && path.basename(f.file_stored) === f.file_stored);
        check(/\.(pdf|docx|xlsx|pptx|txt|md|json|csv|png|jpe?g|webp)$/i.test(f.file_name));
        const contents = await fs.readFile(path.join(services.uploadsDir, f.file_stored));
        const data = 'data:' + f.file_mime + ';base64,' + contents.toString('base64');
        const part =
          f.file_type === 'image'
            ? { type: 'input_image', image_url: data }
            : { type: 'input_file', filename: f.file_name, file_data: data };
        actorFor(s);
        const r = await s.api.respond({
          model: s.bot.config.backend,
          input: [{ role: 'user', content: [part, { type: 'input_text', text: args.question }] }],
          max_output_tokens: 2000,
        });
        usage(s, r.usage);
        return r.text;
      }
      case 'send_message':
        return {
          messageId: services.publishBotTextMessage(s.bot, { chat_id: chatId, id: null }, args.text)?.id,
        };
      case 'create_poll':
        return {
          messageId: messageActions.createPollMessage({
            actor,
            chatId,
            text: args.question,
            poll: { options: args.options },
            aiGenerated: true,
            aiBotId: s.bot.id,
          }).message.id,
        };
      case 'vote_poll':
        messageActions.votePoll({ actor, messageId, optionTexts: args.options });
        break;
      case 'react':
        messageActions.toggleReaction({ actor, messageId, emoji: args.emoji });
        break;
      case 'pin':
        check(canChat(chatId, actor, 'pin'));
        messageActions.pinMessage({ actor, messageId });
        break;
      case 'unpin':
        services.unpin(actor, messageId);
        break;
      case 'document':
        addFile(s, args.title + '.md', Buffer.from(args.content));
        break;
      case 'chatshot': {
        const { image } = await services.generateChatShotImageForContext({
          chatId,
          actorUserId: s.userId,
          contextText: JSON.stringify(store.history(s, 50).reverse()),
        });
        addFile(s, image.originalName || 'chatshot.png', image.buffer);
        break;
      }
      default:
        check(false, 'tool_invalid');
    }
    return { ok: true };
  }
  function approve(s, name, args, manual, key) {
    return new Promise((resolve) => {
      const id = randomUUID();
      const timer = setTimeout(() => decide(s, id, false), 90000);
      s.pending.set(id, { view: { id, name, args, manual }, resolve, timer, key });
    });
  }
  function decide(s, id, approved, output = '') {
    const item = s.pending.get(id);
    if (!item) return false;
    s.pending.delete(id);
    clearTimeout(item.timer);
    item.resolve({ approved: approved === true, output: String(output).slice(0, 12000) });
    return true;
  }
  async function call(s, item, key) {
    const mcp = item.type === 'mcp_approval_request',
      custom = item.type === 'custom_tool_call';
    const name = mcp ? item.server_label + '.' + item.name : item.name;
    const manual = !mcp && !Object.hasOwn(actions, name);
    const ref = mcp ? item.id : item.call_id;
    if (!ref || s.calls.has(ref)) return null;
    s.calls.add(ref);
    const mark = (status) =>
      db
        .prepare(
          `INSERT INTO ai_voice_tool_calls VALUES(?,?,?,?)
      ON CONFLICT(session_id,ref) DO UPDATE SET status=excluded.status`
        )
        .run(s.id, ref, name, status);
    mark('pending');
    let ok = false,
      output;
    try {
      const args = custom ? item.input : JSON.parse(item.arguments || '{}');
      const read = !manual && !mcp && ['read_chat', 'search_chat', 'weather'].includes(name);
      const answer = read ? { approved: true } : await approve(s, name, args, manual, key);
      actorFor(s);
      if (!answer.approved) {
        mark('denied');
        output = { error: 'declined' };
      } else {
        output = mcp ? null : manual ? answer.output : await run(s, name, args);
        ok = true;
        mark(mcp ? 'approved' : 'completed');
      }
    } catch {
      mark('failed');
      output = { error: 'unavailable or not permitted' };
    }
    if (mcp) return { type: 'mcp_approval_response', approval_request_id: ref, approve: ok };
    return {
      type: custom ? 'custom_tool_call_output' : 'function_call_output',
      call_id: ref,
      ...(item.caller ? { caller: item.caller } : {}),
      output: JSON.stringify(output).slice(0, 38000),
    };
  }
  async function collect(s, item) {
    if (s.test) return;
    if (item.type === 'image_generation_call' && item.result) {
      const format = ['webp', 'jpeg'].includes(item.output_format) ? item.output_format : 'png';
      addFile(s, 'image-' + (s.artifacts.length + 1) + '.' + format, Buffer.from(item.result, 'base64'));
    }
    for (const a of item.content?.flatMap((x) => x.annotations || []) || []) {
      if (a.type === 'url_citation' && /^https?:\/\//i.test(a.url) && s.sources.size < 30)
        s.sources.add(a.url);
      if (a.type === 'container_file_citation' && a.container_id && a.file_id && !s.files.has(a.file_id)) {
        check(s.files.size < 10 && /^[\w-]+$/.test(a.file_id) && /^[\w-]+$/.test(a.container_id), 'artifact');
        s.files.add(a.file_id);
        const data = await s.api.request(
          '/containers/' +
            encodeURIComponent(a.container_id) +
            '/files/' +
            encodeURIComponent(a.file_id) +
            '/content',
          null,
          true
        );
        addFile(s, a.filename || 'result.bin', data);
      }
    }
  }
  function backend(s, envelope) {
    const event = envelope.event;
    if (!event || s.done) return;
    const key = envelope.delegation_id || event.response_id || event.response?.id;
    const group = s.groups.get(key) || [];
    if (event.type === 'response.created') s.busy.add(key);
    if (event.type === 'response.output_text.annotation.added' && event.annotation?.type === 'url_citation') {
      highlightLink(s, event.annotation.url, event.annotation.title);
    }
    if (event.type === 'response.output_item.added' && event.item?.type !== 'message') {
      s.activity = event.item?.type === 'web_search_call' ? 'searching' : 'toolBusy';
    }
    if (event.type === 'response.output_item.done') {
      const item = event.item;
      collectHighlights(s, item);
      if (['function_call', 'mcp_approval_request', 'custom_tool_call'].includes(item.type) && !s.closing) {
        group.push(call(s, item, key));
        s.groups.set(key, group);
      } else {
        if (
          item.id &&
          /^(?:web_search|file_search|mcp|image_generation|code_interpreter|shell|tool_search)_call$/.test(
            item.type
          )
        ) {
          db.prepare('INSERT OR IGNORE INTO ai_voice_tool_calls VALUES(?,?,?,?)').run(
            s.id,
            item.id,
            item.type,
            item.status || 'completed'
          );
        }
        const job = collect(s, item)
          .catch(() => {
            s.problem = 'artifact';
          })
          .finally(() => s.jobs.delete(job));
        s.jobs.add(job);
      }
    }
    if (
      ['response.failed', 'response.cancelled', 'response.completed', 'response.incomplete'].includes(
        event.type
      )
    ) {
      s.groups.delete(key);
      s.busy.delete(key);
      if (!s.busy.size) s.activity = null;
      usage(s, event.response?.usage);
      if (event.type !== 'response.completed') {
        for (const [id, pending] of s.pending) if (pending.key === key) decide(s, id, false);
        s.problem = 'provider';
        return;
      }
      if (group.length)
        Promise.all(group)
          .then((results) => {
            if (s.closing || s.done || !store.allowed(s)) return;
            const items = results.filter(Boolean);
            for (const item of items) s.send({ type: 'response.item.create', event_id: randomUUID(), item });
            if (items.length) s.send({ type: 'response.create', event_id: randomUUID() });
          })
          .catch(() => {
            s.problem = 'tool_invalid';
          });
    }
  }
  return { backend, decide };
}
module.exports = createTools;
