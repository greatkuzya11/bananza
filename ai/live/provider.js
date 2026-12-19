'use strict';
const WebSocket = require('ws');
const { check } = require('./config');
const root = 'https://api.openai.com/v1';
function provider(key) {
  const headers = { Authorization: 'Bearer ' + key };
  async function request(uri, body, binary = false) {
    check(key, 'unavailable', 503);
    const form = body instanceof FormData;
    const response = await fetch(root + uri, {
      headers: form ? headers : { ...headers, 'Content-Type': 'application/json' },
      method: body ? 'POST' : 'GET',
      body: form ? body : body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(45000),
    });
    if (!response.ok) {
      const error = await response.json().catch(() => ({}));
      const code =
        response.status === 429
          ? 'quota'
          : response.status === 401
            ? 'key'
            : response.status === 403
              ? 'restricted'
              : 'provider';
      const param = String(error.error?.param || '')
        .replace(/[^a-zA-Z0-9._[\]-]/g, '')
        .slice(0, 100);
      throw Object.assign(new Error(code), { liveCode: code, status: 502, param });
    }
    if (!binary) return response.json();
    const chunks = [];
    let bytes = 0;
    for await (const chunk of response.body) {
      bytes += chunk.length;
      check(bytes <= 12 * 1024 * 1024, 'too_large');
      chunks.push(chunk);
    }
    return Buffer.concat(chunks);
  }
  async function respond(body) {
    const r = await request('/responses', { ...body, store: false });
    const result = r.output
      ?.flatMap((x) => x.content || [])
      .filter((x) => x.type === 'output_text')
      .map((x) => x.text)
      .join('\n');
    check(result, 'provider', 502);
    return { text: result, usage: r.usage };
  }
  const connect = (id) =>
    new WebSocket('wss://api.openai.com/v1/live/sessions/' + encodeURIComponent(id) + '/attach', {
      headers,
      handshakeTimeout: 8000,
      maxPayload: 24 * 1024 * 1024,
    });
  return { request, respond, connect };
}
module.exports = provider;
