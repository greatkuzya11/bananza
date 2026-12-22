'use strict';

const { createHash } = require('node:crypto');

// Input/output deltas can overlap. Keep each speaker's adjacent deltas together,
// exactly as in the expanded conversation card.
function transcriptTurns(pieces) {
  const turns = [];
  const last = Object.create(null);
  for (const piece of pieces) {
    if (!last[piece.speaker] || piece.start_ms - last[piece.speaker].end > 1300) {
      last[piece.speaker] = { speaker: piece.speaker, start: piece.start_ms, text: '' };
      turns.push(last[piece.speaker]);
    }
    last[piece.speaker].text += piece.fragment;
    last[piece.speaker].end = piece.end_ms;
  }
  return turns;
}

// Internal loader; caller-facing readers must first check membership/visibility.
// Only published, ended conversations are eligible for shared summaries.
function loadTranscript(db, sessionId) {
  const session = db.prepare(`SELECT s.*, coalesce(u.display_name, 'User') AS caller
    FROM ai_voice_sessions s LEFT JOIN users u ON u.id=s.user_id
    JOIN messages m ON m.id=s.message_id AND m.chat_id=s.chat_id
    WHERE s.id=? AND s.ended IS NOT NULL AND m.ai_notice_type='live_voice' AND m.is_deleted=0`).get(sessionId);
  if (!session) return null;
  const pieces = db.prepare(`SELECT speaker,start_ms,end_ms,fragment FROM ai_voice_transcripts
    WHERE session_id=? ORDER BY start_ms,seq`).all(sessionId);
  if (!pieces.length) return null;
  const text = transcriptTurns(pieces).map(turn =>
    `${turn.speaker === 'user' ? session.caller : session.bot_name || 'Bot'}: ${turn.text}`
  ).join('\n');
  if (!text.trim()) return null;
  return { session, text, version: createHash('sha256').update(text).digest('hex') };
}

module.exports = { transcriptTurns, loadTranscript };
