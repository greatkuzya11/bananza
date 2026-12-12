import assert from 'node:assert/strict';
import test from 'node:test';
import { createHash } from 'node:crypto';
import { readFile } from 'node:fs/promises';
import { ClubSoundtrack, soundtrack } from '../lib/soundtrack.ts';
import { ClubAudio } from '../lib/club-audio.ts';
import { levelResultBuffer } from '../lib/arcade-sounds.ts';

// The three arena MP3s are the original Git blobs. The main theme is the full WAV encoded as MP3.
test('the menu and all three tables ship four distinct recordings from Bananas Heroes', async () => {
  const originals = {emerald:'7a3c3c24f4a9fe89d3f35b5a822a80ba840ee294',midnight:'19abf8d346b1d9bd4c3f6c095c5ff7c5beb42fba',garnet:'ac73d14149df38668df19c592b7da2fb960771e1'};
  const tracks = new Set();
  for (const [scene,track] of Object.entries(soundtrack)) {
    const bytes = await readFile(new URL('../../../public/billiards/sound/'+track.file,import.meta.url));
    const id = createHash('sha1').update('blob '+bytes.length+'\0').update(bytes).digest('hex');
    if (scene in originals) assert.equal(id,originals[scene]);
    tracks.add(id);
  }
  assert.equal(soundtrack.menu.file,'bananas_heroes_maintheme.mp3');
  assert.equal(tracks.size,4);
});

test('match results use the original WAVs, independently of music, and respect mute and scene changes', async t => {
  const hashes = {
    'victory_stinger.wav':'43535dd4b5facfb95a1eaed7de712431c0670870',
    'gameover_stinger.wav':'09c72ef4373442664ca5b5a50aa060d05e6df0d9',
  };
  const original = Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{hidden:false}});
  t.after(()=>original ? Object.defineProperty(globalThis,'document',original) : delete globalThis.document);
  const fetched = [], played = [];
  t.mock.method(globalThis,'fetch',async path => {
    const file = path.split('/').at(-1);
    fetched.push(file);
    const data = await readFile(new URL('../../../public'+path,import.meta.url));
    assert.equal(data.subarray(8,12).toString(),'WAVE');
    assert.equal(createHash('sha1').update('blob '+data.length+'\0').update(data).digest('hex'),hashes[file]);
    return new Response(data);
  });
  const output = {gain:{setTargetAtTime(){}}};
  const ctx = {
    state:'running',currentTime:0,
    async decodeAudioData(bytes){return {size:bytes.byteLength};},
    createBufferSource(){return {
      connect(node){assert.equal(node,output);},disconnect(){},stop(){this.stopped=true;},
      start(){played.push(this);},
    };},
  };
  const audio = new ClubAudio();
  audio.ctx=ctx;audio.effectsLevel=output;audio.setMusicEnabled(false);
  // Finish before the first download completes, then leave that table.
  audio.finish(true);audio.setScene('emerald');
  const win=await levelResultBuffer(ctx,true), loss=await levelResultBuffer(ctx,false);
  assert.ok(win && loss);assert.notDeepEqual(win,loss);assert.deepEqual(played,[]);
  audio.finish(true);await Promise.resolve();
  audio.finish(false);await Promise.resolve();
  assert.deepEqual(played.map(source=>source.buffer),[win,loss]);
  assert.equal(played[0].stopped,true);
  audio.setEnabled(false);assert.equal(played[1].stopped,true);
  audio.finish(true);await Promise.resolve();
  audio.setEnabled(true);document.hidden=true;audio.finish(false);await Promise.resolve();
  assert.equal(played.length,2);
  assert.deepEqual(fetched,Object.keys(hashes));
});

function studio(t) {
  class Player extends EventTarget {
    paused=true; readyState=4; currentTime=0; src=''; played=[]; removed=false;
    pause() { this.paused=true; }
    play() { this.paused=false; this.played.push(this.src); this.dispatchEvent(new Event('playing')); return Promise.resolve(); }
    load() { this.currentTime=0; }
    removeAttribute(k) { if (k==='src') this.src=''; }
    remove() { this.removed=true; }
  }
  const player=new Player();
  const original=Object.getOwnPropertyDescriptor(globalThis,'document');
  Object.defineProperty(globalThis,'document',{configurable:true,value:{
    createElement(tag) {assert.equal(tag,'audio');return player;},body:{appendChild(el){assert.equal(el,player);}},
  }});
  t.after(()=>original ? Object.defineProperty(globalThis,'document',original) : delete globalThis.document);
  t.mock.timers.enable({apis:['setTimeout']});
  const gain={value:0,cancelScheduledValues(){},setValueAtTime(v){this.value=v;},setTargetAtTime(v){this.value=v;}};
  const node={gain,connect(other){return other;},disconnect(){}};
  const ctx={currentTime:0,createGain:()=>node,createMediaElementSource:el=>{assert.equal(el,player);return node;}};
  return {music:new ClubSoundtrack(ctx,node),player,gain};
}

test('only the final selected scene plays, on one looping element; dialogs never restart a track', t => {
  const {music,player,gain}=studio(t);
  music.update('menu',false); assert.equal(player.src,'');
  music.update('menu',true); assert.equal(player.loop,true); assert.equal(player.played.length,1);
  assert.equal(player.src,'/billiards/sound/'+soundtrack.menu.file); assert.equal(gain.value,soundtrack.menu.gain);
  music.update('emerald',true); t.mock.timers.tick(60); music.update('midnight',true);
  t.mock.timers.tick(60); music.update('menu',true); t.mock.timers.tick(200);
  assert.equal(player.played.length,1); assert.equal(gain.value,soundtrack.menu.gain);
  for (const scene of ['emerald','midnight','garnet','menu']) {
    music.update(scene,true);music.update(scene,true);t.mock.timers.tick(150);
    assert.equal(player.src,'/billiards/sound/'+soundtrack[scene].file);assert.equal(player.title,soundtrack[scene].title);
    assert.equal(gain.value,soundtrack[scene].gain);
  }
  assert.equal(player.played.length,5);
  music.update('midnight',true);music.dispose();t.mock.timers.tick(1000);
  assert.equal(player.src,'');assert.equal(player.removed,true);assert.equal(player.played.length,5);
});

test('muting or hiding during a fade cancels the switch; resuming the same track preserves its position', t => {
  const {music,player}=studio(t);
  music.update('garnet',true);player.currentTime=48;
  music.update('midnight',true);music.update('midnight',false);t.mock.timers.tick(300);
  assert.equal(player.paused,true);assert.equal(player.played.length,1);
  music.update('garnet',true);assert.equal(player.currentTime,48);assert.equal(player.paused,false);
  music.update('garnet',false);music.update('menu',false);assert.equal(player.title,soundtrack.garnet.title);
  music.update('menu',true);assert.equal(player.src,'/billiards/sound/'+soundtrack.menu.file);
  music.dispose();
});
