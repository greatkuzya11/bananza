'use strict';

const BAR_COUNT = 48;

// Each bar measures speech coverage, not audio amplitude. The two speakers'
// intervals can overlap, so only count time beyond the previous end.
function speechCoverage(duration, intervals) {
  const spans = intervals.filter(([start, end]) =>
    Number.isFinite(start) && Number.isFinite(end) && start >= 0 && end > start
  ).sort((a, b) => a[0] - b[0]);
  if (!spans.length) return [];

  // Session duration is rounded to seconds, including sub-second calls.
  const length = spans.reduce((ms, [, end]) => Math.max(ms, end), duration * 1000);
  const bins = Array(BAR_COUNT).fill(0);
  let cursor = 0;
  for (const [start, end] of spans) {
    if (end <= cursor) continue;
    const from = Math.max(start, cursor) / length * BAR_COUNT;
    const to = end / length * BAR_COUNT;
    for (let i = Math.floor(from); i < to; i++) {
      bins[i] += Math.min(i + 1, to) - Math.max(i, from);
    }
    cursor = end;
  }
  // A light three-point filter softens transitions without filling long pauses.
  return bins.map((value, i) =>
    Math.round(100 * ((bins[i - 1] ?? value) + 4 * value + (bins[i + 1] ?? value)) / 6)
  );
}

function createLiveCardHydrator(db) {
  const metadata = db.prepare(`
    SELECT s.message_id, s.duration, u.display_name AS caller,
      (SELECT json_group_array(json_array(t.start_ms, t.end_ms))
         FROM ai_voice_transcripts t WHERE t.session_id = s.id) AS intervals
    FROM ai_voice_sessions s
    JOIN messages m ON m.id = s.message_id AND m.chat_id = s.chat_id
    LEFT JOIN users u ON u.id = s.user_id
    WHERE s.message_id IN (SELECT value FROM json_each(?))
      AND m.ai_notice_type = 'live_voice' AND NOT m.is_deleted
  `);
  return function attachLiveCards(messages) {
    const cards = messages.filter(m => m.ai_notice_type === 'live_voice' && !m.is_deleted);
    if (!cards.length) return;
    const byId = new Map(cards.map(m => [m.id, m]));
    for (const row of metadata.iterate(JSON.stringify([...byId.keys()]))) {
      const duration = Math.max(0, Number(row.duration) || 0);
      byId.get(row.message_id).live_voice_meta = {
        caller: row.caller || '',
        duration,
        waveform: speechCoverage(duration, JSON.parse(row.intervals)),
      };
    }
  };
}

module.exports = { createLiveCardHydrator, speechCoverage };
