import { playSuperSound } from './super-sounds';
import type { SuperId } from './super-shots';
import { levelResultBuffer, playArcadeSound, warmClubSounds, type ArcadeSound } from './arcade-sounds';
import { ClubSoundtrack, type MusicScene } from './soundtrack';

type Impact = "cue" | "collide" | "rail" | "pocket";
type Mode = [frequency: number, decay: number, amplitude: number];
type Tap = [delay: number, gain: number, pitch: number];
type Instrument = { modes: Mode[]; taps: Tap[]; noise: number; noiseDecay: number; damping: number; length: number };

const instruments: Record<Impact, Instrument> = {
  cue: {
    modes: [[345, .033, .50], [701, .015, .35], [1240, .008, .24], [2720, .003, .17]],
    taps: [[0, 1, 1], [.009, .14, .71]], noise: .42, noiseDecay: .0038, damping: .47, length: .115,
  },
  collide: {
    modes: [[845, .013, .22], [1870, .008, .43], [3090, .005, .25], [4920, .0028, .14]],
    taps: [[0, 1, 1]], noise: .26, noiseDecay: .0024, damping: .84, length: .070,
  },
  rail: {
    modes: [[151, .043, .52], [297, .029, .32], [484, .016, .23], [708, .009, .09]],
    taps: [[0, 1, 1], [.007, .12, .94]], noise: .25, noiseDecay: .009, damping: .17, length: .19,
  },
  pocket: {
    modes: [[130, .066, .51], [235, .038, .35], [454, .022, .25], [1010, .009, .13]],
    taps: [[0, .65, 1.26], [.047, 1, .88], [.108, .39, .72], [.162, .15, .62]],
    noise: .48, noiseDecay: .018, damping: .14, length: .40,
  },
};

const clamp = (value: number, min: number, max: number) => Number.isFinite(value) ? Math.min(max, Math.max(min, value)) : min;

function noiseGenerator(seed: number) {
  let state = seed >>> 0;
  return () => {
    state = (Math.imul(state, 1664525) + 1013904223) >>> 0;
    return state / 2147483648 - 1;
  };
}

function synthImpact(ctx: AudioContext, name: Impact, variant: number): AudioBuffer {
  const shape = instruments[name];
  const rate = ctx.sampleRate;
  const buffer = ctx.createBuffer(1, Math.ceil(shape.length * rate), rate);
  const channel = buffer.getChannelData(0);
  const random = noiseGenerator(6271 + 581 * variant + 43 * name.charCodeAt(0));
  const tuning = 1 + .055 * random();
  for (const [delay, level, pitch] of shape.taps) {
    const start = Math.round(delay * (1 + .08 * random()) * rate);
    const modes = shape.modes.map(([frequency, decay, gain]) => {
      const w = 2 * Math.PI * Math.min(frequency * pitch * tuning * (1 + .014 * random()), rate * .45) / rate;
      const loss = Math.exp(-1 / (rate * decay));
      return { c: 2 * loss * Math.cos(w), d: loss * loss, prev: 0, current: Math.sin(w) * gain };
    });
    let pink = 0, noiseEnvelope = shape.noise;
    const noiseLoss = Math.exp(-1 / (rate * shape.noiseDecay));
    for (let i = start; i < channel.length; i++) {
      let sum = 0;
      for (const mode of modes) {
        sum += mode.current;
        const next = mode.c * mode.current - mode.d * mode.prev;
        mode.prev = mode.current;
        mode.current = next;
      }
      pink += shape.damping * (random() - pink);
      noiseEnvelope *= noiseLoss;
      const attack = Math.min(1, (i - start) / (rate * .00045));
      channel[i] += level * attack * (sum + pink * noiseEnvelope);
    }
  }
  return buffer;
}

function roomResponse(ctx: AudioContext) {
  const rate = ctx.sampleRate, duration = .29;
  const impulse = ctx.createBuffer(2, Math.ceil(duration * rate), rate);
  for (let side = 0; side < 2; side++) {
    const channel = impulse.getChannelData(side);
    const random = noiseGenerator(1389 + 819 * side);
    let wood = 0;
    const diffuseStart = Math.ceil(.028 * rate);
    for (let i = diffuseStart; i < channel.length; i++) {
      const time = i / rate - .028;
      wood += .19 * (random() - wood);
      channel[i] = wood * Math.exp(-time * 22) * .027 * Math.sqrt(48000 / rate);
    }
    [.014, .022, .037, .049, .072].forEach((time, index) => {
      const position = Math.round((time + side * (.0021 + .0007 * index)) * rate);
      channel[position] += .22 * Math.exp(-index * .37) * (index % 2 ? -1 : 1);
    });
  }
  return impulse;
}

const EFFECT_GAIN = .76;
const MUSIC_GAIN = .17;
const tonalRoot: Record<MusicScene, number> = { menu: 293.66, emerald: 293.66, midnight: 261.63, garnet: 220 };
type UIEvent = 'click' | 'confirm' | 'error';

export class ClubAudio {
  enabled = true;
  private musicEnabled = true;
  private scene: MusicScene = 'menu';
  private ctx?: AudioContext;
  private bus?: GainNode;
  private effectsLevel?: GainNode;
  private musicLevel?: GainNode;
  private music?: ClubSoundtrack;
  private resultSource?: AudioBufferSourceNode;
  private resultRequest = 0;
  private buffers = new Map<string, AudioBuffer>();
  private variant = 0;
  private resuming = false;
  private lastCollision = -1;
  private lastUI = -1;
  private lastPickup = -1;
  private burstStart = -1;
  private burstCount = 0;

  private onGesture = () => this.unlock();
  private onVisibility = () => {
    if (document.hidden) this.stopResult();
    this.syncEffects();
    this.syncMusic();
    if (!document.hidden && this.ctx && this.ctx.state !== 'running') this.unlock();
  };

  unlock(): void {
    if (typeof window === 'undefined' || document.hidden) return;
    // A room invitation may be opened before the first touch. Mobile browsers
    // grant activation on touch release, after the canvas has seen pointerdown.
    if (navigator.userActivation && !navigator.userActivation.hasBeenActive) {
      window.addEventListener('pointerup', this.onGesture, { passive: true });
      window.addEventListener('keydown', this.onGesture);
      return;
    }
    window.removeEventListener('pointerup', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);

    if (!this.ctx || this.ctx.state === 'closed') {
      const Audio = window.AudioContext || (window as Window & { webkitAudioContext?: typeof AudioContext }).webkitAudioContext;
      if (!Audio) return;
      try {
        const ctx = this.ctx = new Audio({ latencyHint: 'interactive' });
        const bus = this.bus = ctx.createGain();
        const effects = this.effectsLevel = ctx.createGain();
        const music = this.musicLevel = ctx.createGain();
        const room = ctx.createConvolver();
        room.normalize = false;
        room.buffer = roomResponse(ctx);
        const wet = ctx.createGain();
        wet.gain.value = .22;
        const limiter = ctx.createDynamicsCompressor();
        limiter.threshold.value = -10;
        limiter.knee.value = 6;
        limiter.ratio.value = 5;
        limiter.attack.value = .002;
        limiter.release.value = .085;
        bus.connect(effects);
        bus.connect(room).connect(wet).connect(effects);
        effects.connect(limiter);
        music.connect(limiter);
        this.music = new ClubSoundtrack(ctx, music);
        limiter.connect(ctx.destination);
        effects.gain.value = this.enabled ? EFFECT_GAIN : 0;
        music.gain.value = MUSIC_GAIN;
        document.addEventListener('visibilitychange', this.onVisibility);
        ctx.onstatechange = () => { if (this.ctx === ctx) this.syncMusic(); };
      } catch {
        this.dispose();
        return;
      }
    }
    const ctx = this.ctx;
    if (this.enabled) warmClubSounds(ctx);
    if (ctx.state !== 'running' && !this.resuming) {
      this.resuming = true;
      void ctx.resume().catch(() => undefined).finally(() => {
        if (this.ctx === ctx) {
          this.resuming = false;
          this.syncMusic();
        }
      });
    }
    this.syncMusic();
  }

  setEnabled(value: boolean): void {
    this.enabled = value;
    if (!value) this.stopResult();
    this.syncEffects();
  }
  private syncEffects(): void {
    if (this.effectsLevel && this.ctx) {
      this.effectsLevel.gain.setTargetAtTime(this.enabled && !document.hidden ? EFFECT_GAIN : 0, this.ctx.currentTime, .006);
    }
  }

  setMusicEnabled(value: boolean): void {
    this.musicEnabled = value;
    this.syncMusic();
  }
  setScene(scene: MusicScene): void {
    if (this.scene === scene) return;
    this.stopResult();
    this.scene = scene;
    this.syncMusic();
  }

  private syncMusic(): void {
    if (!this.music || !this.ctx) return;
    // The first media play and AudioContext.resume must both see the user gesture on iOS.
    const audible = this.musicEnabled && !document.hidden && (this.ctx.state === 'running' || this.resuming);
    this.music.update(this.scene, audible);
  }

  private duckMusic(hold: number, depth: number): void {
    if (!this.ctx || !this.musicLevel || !this.music?.playing) return;
    const gain = this.musicLevel.gain, now = this.ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(MUSIC_GAIN * depth, now, .025);
    gain.setTargetAtTime(MUSIC_GAIN, now + hold, .15);
  }

  // The short triangular pitch glides answer the physical contacts. Keep
  // them off ordinary ball-to-ball hits so a busy break remains intelligible.
  private chip(type: OscillatorType, from: number, to: number, delay: number, duration: number, volume: number): void {
    const ctx = this.ctx;
    if (!this.enabled || !ctx || !this.bus || document.hidden || (ctx.state !== 'running' && !this.resuming)) return;
    const t = ctx.currentTime + delay;
    const osc = ctx.createOscillator(), gain = ctx.createGain();
    osc.type = type;
    osc.frequency.setValueAtTime(from, t);
    osc.frequency.exponentialRampToValueAtTime(to, t + duration * .82);
    gain.gain.setValueAtTime(.0001, t);
    gain.gain.exponentialRampToValueAtTime(volume, t + .004);
    gain.gain.exponentialRampToValueAtTime(volume * .43, t + duration * .39);
    gain.gain.exponentialRampToValueAtTime(.0001, t + duration);
    osc.connect(gain).connect(this.bus);
    osc.onended = () => { osc.disconnect(); gain.disconnect(); };
    osc.start(t);
    osc.stop(t + duration + .005);
  }

  private impact(name: Impact, strength: number, pan = 0): void {
    const ctx = this.ctx;
    if (!this.enabled || !ctx || !this.bus || document.hidden || (ctx.state !== 'running' && !this.resuming)) return;
    const energy = clamp(strength, 0, 1);
    if (energy <= .012 && name !== 'pocket') return;
    const now = ctx.currentTime;
    if (name === 'collide' || name === 'rail') {
      if (now - this.burstStart > .055) {
        this.burstStart = now;
        this.burstCount = 0;
      }
      if (this.burstCount >= 6 || (name === 'collide' && energy < .34 && now - this.lastCollision < .009)) return;
      if (name === 'collide') this.lastCollision = now;
      this.burstCount++;
    }
    const variant = ++this.variant % 5;
    const key = name + variant;
    let buffer = this.buffers.get(key);
    if (!buffer) {
      buffer = synthImpact(ctx, name, variant);
      this.buffers.set(key, buffer);
    }
    const source = ctx.createBufferSource(), level = ctx.createGain();
    source.buffer = buffer;
    source.playbackRate.value = .92 + energy * .10 + variant * .008;
    const base = name === 'pocket' ? .22 : .015;
    level.gain.value = base + (name === 'collide' ? .46 : .55) * Math.pow(energy, .68);
    source.connect(level);
    const stereo = ctx.createStereoPanner?.();
    if (stereo) {
      stereo.pan.value = clamp(pan, -1, 1) * .73;
      level.connect(stereo).connect(this.bus);
    } else level.connect(this.bus);
    source.onended = () => { source.disconnect(); level.disconnect(); stereo?.disconnect(); };
    source.start();
  }

  cue(strength: number): void {
    this.impact('cue', strength);
    const power = clamp(strength, 0, 1);
    this.chip('triangle', 412 + 210 * power, 161, 0, .061 + power * .015, .040 + power * .053);
    if (this.enabled) this.duckMusic(.10, .83);
  }
  collide(strength: number, pan = 0): void { this.impact('collide', strength, pan); }
  rail(strength: number, pan = 0): void { this.impact('rail', strength, pan); }

  super(kind:SuperId,pan=0){
    if(!this.enabled||!this.ctx||!this.bus||document.hidden)return;
    playSuperSound(this.ctx,this.bus,kind,pan);
  }
  arcade(name:ArcadeSound,pan=0) {
    if(!this.enabled || !this.ctx || !this.bus || document.hidden)return;
    if(name==='lovi'||name==='lovlyu')this.duckMusic(.55,.42);
    playArcadeSound(this.ctx,this.bus,name,pan);
  }
  pocket(strength: number, pan = 0, ballId?: number, melody=true): void {
    this.impact('pocket', strength, pan);
    if (!melody || !this.enabled || !this.ctx || document.hidden) return;
    if (ballId === 0) {
      this.chip('triangle', 294, 195, .085, .115, .116);
      this.chip('triangle', 220, 147, .178, .15, .085);
      return;
    }
    const now = this.ctx.currentTime;
    if (now - this.lastPickup < .16) return;
    this.lastPickup = now;
    const root = tonalRoot[this.scene];
    this.chip('triangle', root * 2, root * 2.5, .064, .112, .13);
    this.chip('sine', root * 3, root * 4, .149, .19, .095);
    this.duckMusic(.22, .65);
  }

  ui(event: UIEvent = 'click'): void {
    if (!this.ctx || !this.enabled || document.hidden) return;
    const now = this.ctx.currentTime;
    if (now - this.lastUI < .04 && event === 'click') return;
    this.lastUI = now;
    if (event === 'confirm') {
      this.chip('triangle', 490, 622, 0, .078, .126);
      this.chip('triangle', 720, 955, .072, .105, .106);
    } else if (event === 'error') {
      this.chip('triangle', 286, 205, 0, .085, .13);
      this.chip('triangle', 238, 152, .093, .13, .10);
    } else {
      this.chip('triangle', 733, 945, 0, .065, .115);
    }
  }

  finish(won: boolean): void {
    this.stopResult();
    const ctx = this.ctx, output = this.effectsLevel, request = this.resultRequest;
    if (!this.enabled || !ctx || !output || document.hidden) return;
    void Promise.resolve(levelResultBuffer(ctx, won)).then(buffer => {
      if (!buffer || request !== this.resultRequest || document.hidden || (ctx.state !== 'running' && !this.resuming)) return;
      const source = ctx.createBufferSource();
      this.resultSource = source;
      source.buffer = buffer;
      source.connect(output);
      source.onended = () => {
        if (this.resultSource === source) this.resultSource = undefined;
        source.disconnect();
      };
      source.start();
      this.duckMusic(won ? .54 : .62, won ? .5 : .45);
    });
  }

  stopResult(): void {
    this.resultRequest++;
    const source = this.resultSource;
    if (!source) return;
    this.resultSource = undefined;
    source.onended = null;
    source.stop();
    source.disconnect();
  }

  dispose(): void {
    if (typeof window === 'undefined') return;
    this.stopResult();
    window.removeEventListener('pointerup', this.onGesture);
    window.removeEventListener('keydown', this.onGesture);
    document.removeEventListener('visibilitychange', this.onVisibility);
    this.music?.dispose();
    this.music = undefined;
    const ctx = this.ctx;
    this.ctx = undefined;
    if (ctx) {
      ctx.onstatechange = null;
      if (ctx.state !== 'closed') void ctx.close().catch(() => undefined);
    }
    this.bus = this.effectsLevel = this.musicLevel = undefined;
    this.buffers.clear();
    this.resuming = false;
    this.lastCollision = this.lastUI = this.lastPickup = this.burstStart = -1;
    this.burstCount = 0;
  }
}
