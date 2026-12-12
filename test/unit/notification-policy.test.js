const test = require('node:test');
const assert = require('node:assert/strict');
const { computeMute, isMuted, allowsChatNotification } = require('../../notificationPolicy');
const now = Date.parse('2026-03-28T22:30:00Z');

test('mute durations use absolute UTC, including tomorrow across the DST transition', () => {
  assert.equal(computeMute({mute_action:'hour'},null,now).mute_until,'2026-03-28T23:30:00.000Z');
  assert.equal(computeMute({mute_action:'eight_hours'},null,now).mute_until,'2026-03-29T06:30:00.000Z');
  assert.equal(computeMute({mute_action:'tomorrow',time_zone:'Europe/Berlin'},null,now).mute_until,'2026-03-29T07:00:00.000Z');
  assert.equal(computeMute({mute_action:'custom',until:'2026-03-29T09:00:00+02:00'},null,now).mute_until,'2026-03-29T07:00:00.000Z');
  for(const body of [{mute_action:'bad'},{mute_action:'custom',until:'2020-01-01T00:00:00Z'},{mute_action:'custom',until:'2026-03-29T09:00'},{mute_action:'tomorrow',time_zone:'Fake/Zone'}]) assert.throws(()=>computeMute(body,null,now));
});

test('mute expires at its exact boundary, preserves switches and never delivers pre-mute backlog', () => {
  const timed = computeMute({mute_action:'hour'},null,now);
  const row = {...timed,notify_enabled:1,sounds_enabled:0};
  assert.equal(isMuted(row,now+3599999),true);
  assert.equal(allowsChatNotification(row,{now:now+3600000}),true);
  assert.equal(allowsChatNotification({...row,notify_enabled:0},{now:now+3600000}),false);
  assert.equal(allowsChatNotification(row,{now:now+3600000,sentAt:new Date(now-1).toISOString()}),false);
  assert.equal(allowsChatNotification(row,{now:now+3600001,sentAt:new Date(now+1800000).toISOString()}),false);
  assert.equal(allowsChatNotification(row,{now:now+3600002,sentAt:new Date(now+3600001).toISOString()}),true);
  assert.equal(allowsChatNotification(row,{now:now+3600000,sentAt:new Date(now+3600000).toISOString()}),true);
  assert.equal(isMuted(computeMute({mute_action:'forever'},row,now),now+1e12),true);
  const off=computeMute({mute_action:'off'},row,now);
  assert.equal(off.mute_until,null);
  assert.equal(allowsChatNotification({...row,...off},{now}),true);
  assert.deepEqual(computeMute({},row,now),timed);
});
