const { EventEmitter } = require('events');
const Module = require('module');
const https = require('https');

if (process.env.BANANZA_TEST_MOCKS !== '1') {
  return;
}

const originalFetch = typeof globalThis.fetch === 'function' ? globalThis.fetch.bind(globalThis) : null;
const originalHttpsGet = https.get.bind(https);
const originalModuleLoad = Module._load;

function jsonResponse(payload, status = 200, headers = {}) {
  return new Response(JSON.stringify(payload), {
    status,
    headers: {
      'content-type': 'application/json',
      ...headers,
    },
  });
}

function textResponse(body, status = 200, headers = {}) {
  return new Response(body, {
    status,
    headers,
  });
}

function testDelay(ms) {
  const delayMs = Math.max(0, Number(ms || 0));
  return delayMs > 0
    ? new Promise((resolve) => setTimeout(resolve, delayMs))
    : Promise.resolve();
}

function createPreviewHtml(url) {
  return `<!doctype html>
  <html>
    <head>
      <title>Mock Preview Title</title>
      <meta property="og:title" content="Mock Preview Title">
      <meta property="og:description" content="Mock preview description for ${url}">
      <meta property="og:image" content="https://preview.test/assets/banana.png">
    </head>
    <body>
      <h1>Mock preview</h1>
    </body>
  </html>`;
}

globalThis.fetch = async function mockedFetch(input, init = {}) {
  const url = typeof input === 'string' || input instanceof URL
    ? new URL(String(input))
    : new URL(String(input.url));

  if (process.env.BANANZA_TEST_VOICE_CONTEXT_PROBE === '1' &&
      ['api.openai.com', 'api.x.ai', 'api.deepseek.com', 'llm.api.cloud.yandex.net', 'foundation-models.api.cloud.yandex.net'].includes(url.hostname) &&
      /\/(responses|chat\/completions|completion)$/.test(url.pathname)) {
    const body = String(init.body || '');
    const isSummary = body.includes('Summarize a voice conversation as factual context');
    const text = isSummary ? 'VOICE_SHARED_SUMMARY_61. Caller confirmed delivery, 42 units; bot suggested a date, not agreed.' :
      'voice-probe:' + JSON.stringify({
        start: body.includes('VOICE_CONTEXT_START_93'), middle: body.includes('VOICE_CONTEXT_MIDDLE_94'),
        end: body.includes('VOICE_CONTEXT_END_95'), detail: body.includes('ULTRADETAIL_4276'),
        summary: body.includes('VOICE_SHARED_SUMMARY_61'), forbidden: body.includes('VOICE_FORBIDDEN_88'),
        rawMetadata: body.includes('voice_context') || body.includes('source_version'),
      });
    return jsonResponse({ id: 'mock-voice-probe', output_text: text,
      choices: [{ message: { content: text } }],
      result: { alternatives: [{ message: { text }, status: 'FINAL' }] },
      usage: { input_tokens: 10, output_tokens: 20 } });
  }

  if (url.hostname === 'preview.test') {
    return textResponse(createPreviewHtml(url.href), 200, {
      'content-type': 'text/html; charset=utf-8',
    });
  }

  if ((url.hostname === '127.0.0.1' || url.hostname === 'localhost') && url.pathname.endsWith('/transcribe')) {
    return jsonResponse({
      text: 'Mock Vosk transcript',
      model: 'vosk-model-small-ru-0.22',
    });
  }

  if (url.hostname === 'api.openai.com') {
    if (url.pathname === '/v1/containers/cntr_mock/files/cfile_mock/content') {
      if (init.method !== 'GET' || init.body !== undefined) return jsonResponse({}, 400);
      return textResponse('mock contents');
    }
    if(url.pathname==='/v1/live/sessions'){
      const {session,transport}=JSON.parse(init.body);
      if(!session.delegation.responses || session.store || session.client.data_channel.allowed_client_events.length) return jsonResponse({},400);
      if (transport.sdp === 'v=0-repeat' && !JSON.stringify(session.input).includes('Hello world')) return jsonResponse({}, 400);
      if (transport.sdp === 'v=0-hidden' && JSON.stringify(session.input).includes('Hello world')) return jsonResponse({}, 400);
      if (transport.sdp==='v=0-context' && (!JSON.stringify(session.input).includes('read me')||JSON.stringify(session.input).includes('not visible'))) return jsonResponse({},400);
      if (transport.sdp === 'v=0-saved-voice') {
        const responses = session.delegation.responses;
        if (session.model !== 'gpt-live-1' || session.audio.output.voice !== 'marin' ||
            responses.model !== 'test-saved-backend' || !session.instructions.includes('Speak like the saved fixture.') ||
            !responses.instructions.includes('Use the saved Responses instructions.') ||
            !session.input.some(row => row.role === 'developer' && row.content[0]?.text.includes('Welcome from saved settings.')) ||
            session.wake_policy?.type !== 'speech' || session.wake_policy.vad_threshold !== 0.75 ||
            session.idle_timeout_s !== 20 || !responses.tools.some(tool => tool.name === 'read_chat')) {
          return jsonResponse({ error: { message: 'Saved voice settings missing from OpenAI request' } }, 400);
        }
      }
      return jsonResponse({session:{id:'mock-live'},transport:{sdp:'mock-answer'}});
    }
    if(url.pathname==='/v1/responses'&&init.body.includes('"live_prompts"'))return jsonResponse({output:[{content:[{type:'output_text',text:JSON.stringify({voicePrompt:'Voice',instructions:'Tasks'})}]}]});
    if (url.pathname.endsWith('/audio/transcriptions')) {
      await testDelay(process.env.BANANZA_TEST_OPENAI_TRANSCRIPTION_DELAY_MS);
      return jsonResponse({ text: 'Mock OpenAI transcript' });
    }
    if (url.pathname.endsWith('/models')) {
      return jsonResponse({ data: [{ id: 'gpt-4o-mini-transcribe' }] });
    }
    const requestBody = typeof init.body === 'string' ? init.body : '';
    const responseText = process.env.BANANZA_TEST_OPENAI_ECHO_TRANSCRIPT_CONTEXT === '1'
      ? (requestBody.includes('Mock OpenAI transcript')
          ? 'Mock OpenAI transcript-aware response'
          : 'Mock OpenAI response without transcript')
      : process.env.BANANZA_TEST_VOICE_HISTORY === '1' && requestBody.includes('Hello world')
        ? 'Mock voice context received'
        : 'Mock OpenAI response';
    return jsonResponse({
      id: 'mock-openai-response',
      model: 'gpt-4o-mini',
      output_text: responseText,
      choices: [{ message: { content: responseText } }],
      data: [{ url: 'https://preview.test/generated/mock-image.png' }],
    });
  }

  if (url.hostname === 'management-api.x.ai') {
    const auth = init.headers?.Authorization;
    if (init.method !== 'GET' || init.redirect !== 'error' || !init.signal) return jsonResponse({}, 400);
    if (!['Bearer fixture-management-one', 'Bearer fixture-management-two', 'Bearer fixture-management-denied'].includes(auth)) {
      return jsonResponse({ error: 'private upstream error', auth }, 401);
    }
    if (url.pathname === '/auth/management-keys/validation') {
      return jsonResponse({ scope: 'SCOPE_TEAM', scopeId: 'fixture-team',
        acls: ['team-token:endpoint:ListPrepaidBalanceChanges', 'team-token:endpoint:GetAmountToPay'], redactedApiKey: 'private metadata' });
    }
    if (url.pathname === '/v1/billing/teams/fixture-team/postpaid/invoice/preview') {
      if (auth.endsWith('denied')) return jsonResponse({ auth, error: 'private upstream error' }, 403);
      return jsonResponse({ coreInvoice: {
        prepaidCredits: { val: '-232' }, prepaidCreditsUsed: { val: auth.endsWith('one') ? '-29' : '232' },
        lines: [{ description: 'private invoice' }], amountAfterVat: '1200', vatCost: '90',
      } });
    }
    return jsonResponse({}, 404);
  }

  if (url.hostname === 'api.x.ai') {
    if (url.pathname.endsWith('/stt')) {
      return jsonResponse({ text: 'Mock Grok transcript', model: 'speech-to-text' });
    }
    if (url.pathname.endsWith('/models')) {
      return jsonResponse({ data: [{ id: 'grok-2' }, { id: 'speech-to-text' }] });
    }
    return jsonResponse({
      id: 'mock-grok-response',
      model: 'grok-2',
      choices: [{ message: { content: 'Mock Grok response' } }],
      data: [{ url: 'https://preview.test/generated/mock-grok-image.png' }],
    });
  }

  if (url.hostname === 'api.deepseek.com') {
    if (url.pathname === '/v1/tools/asr') {
      if (init.method !== 'POST' || !init.headers?.Authorization?.startsWith('Bearer ') ||
          [...init.body.keys()].join(',') !== 'file' || !init.body.get('file')?.size) {
        return jsonResponse({}, 400);
      }
      return jsonResponse({ text: 'DeepSeek test transcript', duration_ms: 1000, request_id: 'asr-test' });
    }
    if (url.pathname.endsWith('/models')) {
      return jsonResponse({ data: [{ id: 'deepseek-chat' }] });
    }
    return jsonResponse({
      id: 'mock-deepseek-response',
      model: 'deepseek-chat',
      choices: [{ message: { content: 'Mock DeepSeek response' } }],
    });
  }

  if (
    url.hostname === 'llm.api.cloud.yandex.net'
    || url.hostname === 'foundation-models.api.cloud.yandex.net'
  ) {
    return jsonResponse({
      result: {
        alternatives: [{ message: { text: 'Mock Yandex response' }, status: 'FINAL' }],
      },
      models: [{ uri: 'gpt://folder/mock-model' }],
    });
  }

  if (originalFetch) {
    return originalFetch(input, init);
  }

  throw new Error(`Unexpected fetch in test sandbox: ${url.href}`);
};

function createMockHttpsResponse(statusCode, payload) {
  const response = new EventEmitter();
  response.statusCode = statusCode;
  response.headers = { 'content-type': 'application/json' };
  response.setEncoding = () => {};
  setImmediate(() => {
    response.emit('data', JSON.stringify(payload));
    response.emit('end');
  });
  return response;
}

https.get = function mockedHttpsGet(url, options, callback) {
  const cb = typeof options === 'function' ? options : callback;
  const parsed = new URL(String(url));

  if (parsed.hostname === 'geocoding-api.open-meteo.com') {
    const query = String(parsed.searchParams.get('name') || '').trim();
    const response = createMockHttpsResponse(200, {
      results: query
        ? [{
            id: 42,
            name: 'Moscow',
            country: 'Russia',
            admin1: 'Moscow',
            latitude: 55.7558,
            longitude: 37.6173,
            timezone: 'Europe/Moscow',
            country_code: 'RU',
            population: 13000000,
          }]
        : [],
    });
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = (error) => {
      if (error) request.emit('error', error);
    };
    if (cb) process.nextTick(() => cb(response));
    return request;
  }

  if (parsed.hostname === 'nominatim.openstreetmap.org') {
    const isSearch = parsed.pathname.includes('/search');
    const isReverse = parsed.pathname.includes('/reverse');
    if (isSearch || isReverse) {
      const query = String(parsed.searchParams.get('q') || '').trim() || 'Mock place';
      const payload = isSearch
        ? [{
            place_id: 12345,
            lat: '54.7104',
            lon: '20.4522',
            name: query,
            display_name: `${query}, Kaliningrad, Russia`,
            type: 'city',
          }]
        : {
            place_id: 54321,
            lat: parsed.searchParams.get('lat') || '54.7104',
            lon: parsed.searchParams.get('lon') || '20.4522',
            name: 'Mock reverse place',
            display_name: 'Mock reverse place, Kaliningrad, Russia',
            type: 'address',
          };
      const response = createMockHttpsResponse(200, payload);
      const request = new EventEmitter();
      request.setTimeout = () => request;
      request.destroy = (error) => {
        if (error) request.emit('error', error);
      };
      if (cb) process.nextTick(() => cb(response));
      return request;
    }
  }

  if (parsed.hostname === 'api.open-meteo.com') {
    const response = createMockHttpsResponse(200, {
      current: {
        temperature_2m: 21.5,
        weather_code: 1,
        wind_speed_10m: 4.2,
        is_day: 1,
        time: '2026-04-26T12:00',
      },
    });
    const request = new EventEmitter();
    request.setTimeout = () => request;
    request.destroy = (error) => {
      if (error) request.emit('error', error);
    };
    if (cb) process.nextTick(() => cb(response));
    return request;
  }

  return originalHttpsGet(url, options, callback);
};

Module._load = function patchedLoad(request, parent, isMain) {
  if (request === 'gpt-tokenizer/encoding/o200k_base' && process.env.BANANZA_TEST_NO_TOKENIZER === '1') {
    throw Object.assign(new Error('Tokenizer unavailable'), { code: 'MODULE_NOT_FOUND' });
  }
  if (request==='ws' && /[\\/]live[\\/]provider\.js$/.test(parent?.filename)) return require('./liveMock');
  if (request === 'web-push') {
    return {
      generateVAPIDKeys() {
        return {
          publicKey: 'BNANZA_TEST_PUBLIC_KEY',
          privateKey: 'BNANZA_TEST_PRIVATE_KEY',
        };
      },
      setVapidDetails() {},
      async sendNotification(subscription, payload) {
        const endpoint = String(subscription?.endpoint || '');
        if (endpoint.includes('410')) {
          const error = new Error('Endpoint gone');
          error.statusCode = 410;
          throw error;
        }
        globalThis.__BANANZA_TEST_PUSH_CALLS = globalThis.__BANANZA_TEST_PUSH_CALLS || [];
        globalThis.__BANANZA_TEST_PUSH_CALLS.push({
          endpoint,
          payload,
        });
        return { statusCode: 201 };
      },
    };
  }
  return originalModuleLoad(request, parent, isMain);
};
