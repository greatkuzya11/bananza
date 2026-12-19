'use strict';

// Microphone and response deltas may arrive interleaved. Group them exactly
// as in the expanded card, even when both speakers are talking at once.
function transcriptTurns(pieces) {
  const turns = [];
  const last = Object.create(null);
  for (const p of pieces) {
    if (!last[p.speaker] || p.start_ms - last[p.speaker].end > 1300) {
      last[p.speaker] = { speaker: p.speaker, start: p.start_ms, text: '' };
      turns.push(last[p.speaker]);
    }
    last[p.speaker].text += p.fragment;
    last[p.speaker].end = p.end_ms;
  }
  return turns;
}

// Only enrich recent, visible cards. Never persist fragments in embeddings or summaries.
function voiceHistory(db) {
  const recent = db.prepare(`SELECT s.message_id, s.bot_name, u.display_name AS caller,
    (SELECT json_group_array(json_array(speaker,start_ms,end_ms,fragment)) FROM (
      SELECT speaker, start_ms, end_ms, substr(fragment,-1600) AS fragment FROM ai_voice_transcripts
      WHERE session_id=s.id ORDER BY seq DESC LIMIT 201
    )) AS pieces
    FROM ai_voice_sessions s JOIN users u ON u.id=s.user_id
    JOIN messages m ON m.id=s.message_id AND m.chat_id=s.chat_id
    WHERE s.chat_id=? AND m.ai_notice_type='live_voice' AND NOT m.is_deleted
      AND s.message_id IN (SELECT value FROM json_each(?))
      AND NOT EXISTS (SELECT 1 FROM user_hidden_messages WHERE user_id=? AND message_id=m.id)`);
  return (rows, chatId, viewerId) => {
    const ids = rows.filter(r => r.ai_notice_type === 'live_voice').map(r => r.id);
    if (!ids.length || !viewerId) return rows;
    const byId = new Map(rows.map(row => [row.id, row]));
    for (const card of recent.all(chatId, JSON.stringify(ids), viewerId)) {
      const pieces = JSON.parse(card.pieces);
      if (!pieces.length) continue;
      const deltas = pieces.slice(0, 200).reverse().map(([speaker, start_ms, end_ms, fragment]) =>
        ({ speaker, start_ms, end_ms, fragment })
      ).sort((a, b) => a.start_ms - b.start_ms);
      const turns = transcriptTurns(deltas);
      const lines = [];
      let remaining = 1450;
      let shortened = pieces.length > deltas.length;
      for (const turn of turns.reverse()) {
        const name = turn.speaker === 'user' ? card.caller : card.bot_name;
        remaining -= name.length + 3;
        if (remaining <= 0) {
          shortened = true;
          break;
        }
        lines.unshift(name + ': ' + turn.text.slice(-remaining));
        remaining -= turn.text.length;
        if (remaining < 0) shortened = true;
      }
      byId.get(card.message_id).text = (shortened ? '[…] ' : '') + lines.join('\n');
    }
    return rows;
  };
}

module.exports = { voiceHistory, transcriptTurns };
