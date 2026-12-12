import { gameAsset } from './game-assets';

// Each region includes a little silence on either side of its audio. A single
// fetch also keeps the two Russian voice lines ready on browsers without TTS.
const regions = {
  lovi: [0.1200, 0.4010],
  lovlyu: [0.6260, 0.5303],
  fountain: [1.2613, 0.7340],
  vortex: [2.1003, 0.7540],
  volley: [2.9593, 0.4240],
  pocketLow: [3.4883, 0.4240],
  pocketHigh: [4.0172, 0.4240],
  gold: [4.5462, 0.9340],
  goal: [5.5852, 0.8640],
  victoryMarimba: [6.5542, 1.2940],
  victoryStadium: [7.9532, 1.3840],
} as const;

export type ArcadeSound = keyof typeof regions;

const arcadeFile = 'banana-arcade.mp3';
// Bananas Heroes, js/core/audio.js: playLevelWin and playLevelLose.
const resultFiles = { win: 'victory_stinger.wav', loss: 'gameover_stinger.wav' } as const;
type SoundFile = typeof arcadeFile | (typeof resultFiles)[keyof typeof resultFiles];
type SampleBank = { buffer?: AudioBuffer; loading?: Promise<AudioBuffer | undefined>; retryAfter: number };
const banks = new WeakMap<AudioContext, Partial<Record<SoundFile, SampleBank>>>();

function bankFor(ctx: AudioContext, file: SoundFile): SampleBank {
  let samples = banks.get(ctx);
  if (!samples) {
    samples = {};
    banks.set(ctx, samples);
  }
  return samples[file] ??= { retryAfter: 0 };
}

function loadBank(ctx: AudioContext, file: SoundFile, bank: SampleBank) {
  if (ctx.state === 'closed' || bank.loading || performance.now() < bank.retryAfter) return bank.loading;
  bank.loading = (async () => {
    try {
      const response = await fetch(gameAsset('/sound/' + file));
      if (!response.ok || ctx.state === 'closed') throw new Error('Audio unavailable');
      bank.buffer = await ctx.decodeAudioData(await response.arrayBuffer());
      return bank.buffer;
    } catch {
      // A brief connection failure can be retried on the next sound or gesture.
      bank.retryAfter = performance.now() + 1500;
      return undefined;
    } finally {
      bank.loading = undefined;
    }
  })();
  return bank.loading;
}

export function levelResultBuffer(ctx: AudioContext, won: boolean) {
  const file = won ? resultFiles.win : resultFiles.loss;
  const bank = bankFor(ctx, file);
  return bank.buffer ?? loadBank(ctx, file, bank);
}

export function warmClubSounds(ctx: AudioContext): void {
  const bank = bankFor(ctx, arcadeFile);
  if (!bank.buffer) void loadBank(ctx, arcadeFile, bank);
  void levelResultBuffer(ctx, true);
  void levelResultBuffer(ctx, false);
}

export function playArcadeSound(ctx: AudioContext, destination: AudioNode, name: ArcadeSound, pan = 0): void {
  const bank = bankFor(ctx, arcadeFile);
  const requestedAt = performance.now();
  const play = (buffer: AudioBuffer | undefined) => {
    if (!buffer || ctx.state === 'closed' || (typeof document !== 'undefined' && document.hidden)) return;
    // An old call from a previous turn must not suddenly sound after a stalled download.
    if (performance.now() - requestedAt > 950) return;
    const source = ctx.createBufferSource();
    source.buffer = buffer;
    const stereo = pan && Number.isFinite(pan) ? ctx.createStereoPanner?.() : undefined;
    if (stereo) {
      stereo.pan.value = Math.max(-1, Math.min(1, pan)) * .72;
      source.connect(stereo).connect(destination);
    } else {
      source.connect(destination);
    }
    source.onended = () => { source.disconnect(); if (stereo) stereo.disconnect(); };
    const [start, duration] = regions[name];
    source.start(ctx.currentTime, start, duration);
  };
  if (bank.buffer) play(bank.buffer);
  else void loadBank(ctx, arcadeFile, bank)?.then(play);
}
