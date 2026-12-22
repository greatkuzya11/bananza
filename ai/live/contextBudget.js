'use strict';

const tokenizers = new Map();
const byteTokens = value => Buffer.byteLength(String(value || ''), 'utf8');

function encodingCounter(encoding) {
  if (!tokenizers.has(encoding)) {
    try {
      const count = require(`gpt-tokenizer/encoding/${encoding}`).countTokens;
      if (typeof count !== 'function') throw new TypeError('Missing tokenizer');
      tokenizers.set(encoding, value => count(String(value || ''), { disallowedSpecial: new Set() }));
    } catch {
      // Conservative byte-level bound if a tokenizer is unavailable.
      tokenizers.set(encoding, byteTokens);
    }
  }
  return tokenizers.get(encoding);
}

function countTokens(text) {
  return encodingCounter('o200k_base')(text);
}

function counterForModel(provider, model = '') {
  model = String(model).replace(/^ft:/, '');
  if (provider === 'openai') {
    if (/^(?:gpt-(?:4o|4\.1|5|live)|o[134])(?:[.:-]|$)/i.test(model)) return encodingCounter('o200k_base');
    if (/^gpt-(?:3\.5|4)(?:[.:-]|$)/i.test(model)) return encodingCounter('cl100k_base');
  }
  // Never pretend that the OpenAI tokenizer is a hard bound for another
  // provider/custom model. Unknown byte-based tokenizers get a conservative cap.
  return byteTokens;
}

function fits(text, maxChars, maxTokens, counter = countTokens) {
  return text.length <= maxChars && counter(text) <= maxTokens;
}

function fitText(text, maxChars, maxTokens, { tail = false, marker = '[excerpt] ', counter = countTokens } = {}) {
  text = String(text || '');
  if (fits(text, maxChars, maxTokens, counter)) return text;
  if (!fits(marker, maxChars, maxTokens, counter)) return '';
  let low = 0;
  let high = Math.min(text.length, Math.max(0, maxChars - marker.length));
  while (low < high) {
    const mid = Math.ceil((low + high) / 2);
    const candidate = marker + (tail ? text.slice(-mid) : text.slice(0, mid));
    if (fits(candidate, maxChars, maxTokens, counter)) low = mid;
    else high = mid - 1;
  }
  // Avoid splitting a UTF-16 surrogate pair at the chosen boundary.
  let piece = low ? (tail ? text.slice(-low) : text.slice(0, low)) : '';
  if (tail && /^[\uDC00-\uDFFF]/.test(piece)) piece = piece.slice(1);
  if (!tail && /[\uD800-\uDBFF]$/.test(piece)) piece = piece.slice(0, -1);
  const result = marker + piece;
  return fits(result, maxChars, maxTokens, counter) ? result : marker;
}

function voiceContextSettings(settings = {}) {
  const integer = (key, fallback, min, max) => {
    const value = Number(settings[key]);
    return Number.isFinite(value) ? Math.max(min, Math.min(max, Math.round(value))) : fallback;
  };
  return {
    fullChars: integer('voice_context_full_chars', 8000, 1000, 32000),
    summaryChars: integer('voice_context_summary_chars', 3000, 500, 8000),
    tailChars: integer('voice_context_tail_chars', 1500, 0, 8000),
    budgetChars: integer('voice_context_budget_chars', 16000, 8000, 64000),
    budgetTokens: integer('voice_context_budget_tokens', 6000, 2000, 16000),
  };
}

module.exports = { countTokens, counterForModel, fits, fitText, voiceContextSettings };
