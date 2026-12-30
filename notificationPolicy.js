'use strict';
const { DateTime } = require('luxon');

const CHAT_NOTIFICATION_TYPES = new Set(['messages', 'mentions', 'reactions', 'pins', 'billiards', 'foosball']);
function isMuted(row, now = Date.now()) {
  return row?.mute_until === 'forever' || Date.parse(row?.mute_until || '') > now;
}
function computeMute(changes, current, now = Date.now()) {
  if (!Object.hasOwn(changes, 'mute_action')) return {
    mute_until: current?.mute_until || null,
    notification_cutoff_at: current?.notification_cutoff_at || null,
  };
  let until;
  switch (changes.mute_action) {
    case 'off': until = null; break;
    case 'forever': until = 'forever'; break;
    case 'hour': until = new Date(now + 3600000).toISOString(); break;
    case 'eight_hours': until = new Date(now + 8 * 3600000).toISOString(); break;
    case 'tomorrow': {
      const local = DateTime.fromMillis(now, { zone: changes.time_zone || 'UTC' });
      if (!local.isValid) throw new Error('Invalid time zone');
      until = local.plus({ days: 1 }).startOf('day').set({ hour: 9 }).toUTC().toISO();
      break;
    }
    case 'custom': {
      const date = typeof changes.until === 'string' && /(?:Z|[+-]\d\d:\d\d)$/.test(changes.until)
        ? Date.parse(changes.until) : NaN;
      if (!Number.isFinite(date) || date <= now) throw new Error('Choose a future time');
      until = new Date(date).toISOString();
      break;
    }
    default: throw new Error('Invalid mute duration');
  }
  return { mute_until: until, notification_cutoff_at: new Date(now).toISOString() };
}
function allowsChatNotification(row, { now = Date.now(), sentAt = null } = {}) {
  if (!row || row.notify_enabled === 0 || row.notify_enabled === false || isMuted(row, now)) return false;
  if (sentAt && row.notification_cutoff_at && Date.parse(sentAt) <= Date.parse(row.notification_cutoff_at)) return false;
  // Expiry restores new alerts, never alerts that were queued during the mute.
  if (sentAt && Date.parse(row.mute_until || '') > Date.parse(sentAt)) return false;
  return true;
}
module.exports = { CHAT_NOTIFICATION_TYPES, isMuted, computeMute, allowsChatNotification };
