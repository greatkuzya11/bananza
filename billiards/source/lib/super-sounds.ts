import type { SuperId } from './super-shots';

type Timbre = 'sine' | 'triangle' | 'band-noise' | 'low-noise';
type Layer = readonly [
  timbre: Timbre, delayMs: number, durationMs: number, fromHz: number,
  toHz: number, peak: number, attackMs?: number,
];

// Frequencies for noise layers sweep the filter; pitched layers sweep a single oscillator.
const scores: Record<SuperId, readonly Layer[]> = {
  portal: [
    ['band-noise', 0, 145, 1300, 330, .105, 13],
    ['sine', 0, 142, 620, 152, .15, 9],
    ['sine', 128, 212, 171, 750, .15, 13],
    ['triangle', 160, 168, 360, 1090, .051, 12],
  ],
  magnet: [
    ['sine', 0, 272, 146, 248, .115, 36],
    ['triangle', 12, 164, 362, 498, .073, 17],
    ['sine', 86, 141, 512, 675, .068, 15],
    ['sine', 165, 168, 680, 858, .074, 10],
    ['triangle', 235, 68, 1070, 1030, .040],
  ],
  ice: [
    ['band-noise', 0, 57, 2320, 1090, .135],
    ['sine', 3, 148, 1003, 1007, .104],
    ['sine', 32, 180, 1617, 1605, .075],
    ['sine', 76, 150, 2189, 2180, .047],
    ['band-noise', 96, 64, 2080, 1260, .066],
  ],
  jump: [
    ['triangle', 0, 74, 130, 323, .125],
    ['sine', 15, 156, 272, 721, .125, 9],
    ['band-noise', 60, 164, 760, 1990, .070, 33],
    ['sine', 172, 113, 707, 442, .055, 8],
  ],
  slam: [
    ['low-noise', 0, 188, 860, 118, .245],
    ['sine', 0, 210, 151, 57, .22],
    ['triangle', 9, 137, 278, 117, .085],
    ['band-noise', 101, 128, 593, 250, .125, 8],
    ['low-noise', 185, 140, 376, 120, .11, 9],
  ],
  giant: [
    ['sine', 0, 324, 119, 66, .162, 42],
    ['triangle', 4, 296, 351, 147, .096, 22],
    ['sine', 33, 207, 492, 183, .05, 38],
    ['sine', 265, 147, 102, 156, .09, 5],
  ],
  sign: [
    ['band-noise', 0, 29, 1410, 740, .17],
    ['triangle', 0, 82, 293, 253, .17],
    ['sine', 0, 131, 568, 514, .11],
    ['sine', 5, 75, 997, 942, .041],
    ['band-noise', 64, 73, 628, 445, .092],
  ],
  lightning: [
    ['band-noise', 0, 38, 2460, 860, .19],
    ['triangle', 3, 60, 1230, 397, .106],
    ['band-noise', 47, 40, 1780, 2880, .136],
    ['sine', 55, 98, 1030, 382, .083],
    ['sine', 111, 90, 850, 1250, .046],
  ],
  save: [
    ['low-noise', 0, 86, 650, 128, .192],
    ['sine', 0, 109, 204, 100, .158],
    ['triangle', 38, 87, 382, 640, .087],
    ['triangle', 110, 128, 652, 337, .068],
  ],
  flush: [
    ['low-noise', 0, 435, 1350, 380, .212, 37],
    ['band-noise', 95, 388, 940, 226, .119, 74],
    ['sine', 35, 74, 174, 292, .116],
    ['sine', 132, 83, 161, 261, .123],
    ['sine', 230, 74, 149, 244, .105],
    ['sine', 320, 76, 127, 217, .102],
    ['sine', 405, 118, 113, 179, .091],
  ],
  sausage: [
    ['triangle', 0, 205, 162, 458, .095, 42],
    ['sine', 47, 155, 329, 702, .062, 33],
    ['band-noise', 199, 27, 2250, 820, .143, 2],
    ['triangle', 202, 109, 420, 139, .141],
    ['sine', 221, 126, 177, 132, .105, 5],
  ],
  kick: [
    ['band-noise', 0, 59, 620, 1860, .109, 15],
    ['low-noise', 48, 76, 1180, 194, .18, 2],
    ['sine', 50, 138, 182, 76, .184],
    ['triangle', 57, 74, 514, 283, .075],
    ['sine', 120, 93, 277, 418, .058, 6],
  ],
  domino: [
    ['triangle', 0, 68, 612, 542, .106],
    ['band-noise', 0, 23, 1810, 1040, .084, 2],
    ['triangle', 147, 76, 487, 405, .118],
    ['band-noise', 147, 27, 1520, 835, .098, 2],
    ['triangle', 294, 98, 364, 276, .14],
    ['band-noise', 294, 35, 1230, 622, .11, 2],
    ['sine', 304, 120, 198, 136, .091],
  ],
  herring: [
    ['band-noise', 0, 309, 1460, 454, .106, 42],
    ['triangle', 6, 141, 491, 284, .063, 23],
    ['sine', 117, 173, 273, 493, .079, 30],
    ['band-noise', 277, 46, 840, 321, .097],
    ['sine', 280, 82, 229, 139, .106],
  ],
  prapor: [
    ['sine', 0, 72, 745, 1260, .087, 9],
    ['triangle', 59, 99, 1120, 700, .063, 7],
    ['low-noise', 104, 45, 752, 262, .133],
    ['triangle', 106, 48, 299, 177, .107],
    ['low-noise', 174, 44, 803, 315, .119],
    ['triangle', 177, 48, 356, 196, .092],
    ['triangle', 230, 57, 390, 224, .069],
  ],
};

const noiseBuffers = new WeakMap<AudioContext, AudioBuffer>();

function noiseBuffer(ctx: AudioContext): AudioBuffer {
  const cached = noiseBuffers.get(ctx);
  if (cached) return cached;
  const buffer = ctx.createBuffer(1, Math.ceil(ctx.sampleRate * .5), ctx.sampleRate);
  const samples = buffer.getChannelData(0);
  let seed = 0x627568;
  for (let i = 0; i < samples.length; i++) {
    seed = (Math.imul(seed, 1664525) + 1013904223) >>> 0;
    samples[i] = seed / 2147483648 - 1;
  }
  noiseBuffers.set(ctx, buffer);
  return buffer;
}

export function playSuperSound(ctx: AudioContext, destination: AudioNode, kind: SuperId, pan = 0): void {
  if (ctx.state !== 'running' || (typeof document !== 'undefined' && document.hidden)) return;
  const score = scores[kind];
  if (!score) return;
  const stereo = pan && Number.isFinite(pan) ? ctx.createStereoPanner?.() : undefined;
  if (stereo) {
    stereo.pan.value = Math.max(-1, Math.min(1, pan)) * .72;
    stereo.connect(destination);
  }
  const now = ctx.currentTime;
  let voices = score.length;
  for (const [timbre, delay, duration, from, to, peak, attack = 3] of score) {
    const start = now + delay / 1000;
    const end = start + duration / 1000;
    const gain = ctx.createGain();
    gain.gain.setValueAtTime(0, start);
    gain.gain.linearRampToValueAtTime(peak, start + attack / 1000);
    gain.gain.exponentialRampToValueAtTime(peak * .40, start + duration * .00055);
    gain.gain.exponentialRampToValueAtTime(.0001, end);
    gain.connect(stereo || destination);

    let source: AudioScheduledSourceNode;
    let filter: BiquadFilterNode | undefined;
    if (timbre === 'band-noise' || timbre === 'low-noise') {
      const noise = ctx.createBufferSource();
      noise.buffer = noiseBuffer(ctx);
      filter = ctx.createBiquadFilter();
      filter.type = timbre === 'band-noise' ? 'bandpass' : 'lowpass';
      filter.Q.value = .85;
      filter.frequency.setValueAtTime(from, start);
      filter.frequency.exponentialRampToValueAtTime(to, end);
      noise.connect(filter).connect(gain);
      source = noise;
    } else {
      const oscillator = ctx.createOscillator();
      oscillator.type = timbre;
      oscillator.frequency.setValueAtTime(from, start);
      oscillator.frequency.exponentialRampToValueAtTime(to, end);
      oscillator.connect(gain);
      source = oscillator;
    }
    source.onended = () => {
      source.disconnect();
      filter?.disconnect();
      gain.disconnect();
      if (--voices === 0 && stereo) stereo.disconnect();
    };
    source.start(start);
    source.stop(end + .003);
  }
}
