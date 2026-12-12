import { gameAsset } from './game-assets';
import type { Theme } from './pool';

export type MusicScene = 'menu' | Theme;

// Original mode assignments: greatkuzya11/bananasheroes@d6aed9e, js/core/audio.js.
// The menu uses bananas_heroes_maintheme.wav; menu_theme.wav belongs to its tutorial.
// Match the perceived volume of the four recordings while preserving their dynamics.
export const soundtrack = {
  menu:     { file: 'bananas_heroes_maintheme.mp3', title: 'Главная тема Bananas Heroes', gain: .68 },
  emerald:  { file: 'platforms_theme.mp3', title: 'Indie Background', gain: .72 },
  midnight: { file: 'lovlyu_theme.mp3', title: 'Тема «Ловлю»', gain: 1 },
  garnet:   { file: 'library_theme.mp3', title: 'Country Rock And Roll', gain: .89 },
} satisfies Record<MusicScene, { file: string; title: string; gain: number }>;

/** A single streaming player keeps its mobile playback permission across tables. */
export class ClubSoundtrack {
  private readonly media = document.createElement('audio');
  private readonly level: GainNode;
  private readonly source: MediaElementAudioSourceNode;
  private loaded?: MusicScene;
  private next?: MusicScene;
  private timer?: ReturnType<typeof setTimeout>;
  private playRequest?: Promise<void>;

  constructor(private readonly ctx: AudioContext, destination: AudioNode) {
    this.media.hidden = true;
    this.media.loop = true;
    this.media.preload = 'none';
    this.level = ctx.createGain();
    this.level.gain.value = 0;
    this.source = ctx.createMediaElementSource(this.media);
    this.source.connect(this.level).connect(destination);
    this.media.addEventListener('playing', this.onPlaying);
    document.body.appendChild(this.media);
  }

  get playing() { return !this.media.paused; }

  private onPlaying = () => {
    if (this.loaded && !this.next && !this.media.paused) this.fadeTo(soundtrack[this.loaded].gain);
  };

  private fadeTo(value: number) {
    const gain = this.level.gain, now = this.ctx.currentTime;
    gain.cancelScheduledValues(now);
    gain.setTargetAtTime(value, now, .035);
  }

  private cancelSwitch() {
    if (this.timer !== undefined) clearTimeout(this.timer);
    this.timer = undefined;
    this.next = undefined;
  }

  private play() {
    if (this.playRequest || (!this.media.paused && !this.media.error)) return;
    if (this.media.error) this.media.load();
    const request = this.media.play();
    this.playRequest = request;
    // A denied gesture or interrupted load can be retried on the next unlock.
    void request.catch(() => undefined).finally(() => {
      if (this.playRequest === request) this.playRequest = undefined;
    });
  }

  private start(scene: MusicScene) {
    this.cancelSwitch();
    this.media.pause();
    this.playRequest = undefined;
    const track = soundtrack[scene];
    this.level.gain.cancelScheduledValues(this.ctx.currentTime);
    this.level.gain.setValueAtTime(0, this.ctx.currentTime);
    this.loaded = scene;
    this.media.title = track.title;
    this.media.src = gameAsset('/sound/' + track.file);
    this.play();
  }

  update(scene: MusicScene, audible: boolean) {
    if (!audible) {
      this.cancelSwitch();
      this.media.pause();
      this.playRequest = undefined;
      this.fadeTo(0);
      return;
    }
    if (this.next === scene) return;
    const wasFading = this.next !== undefined;
    this.cancelSwitch();
    if (this.loaded === scene) {
      if (wasFading && this.playing) this.fadeTo(soundtrack[scene].gain);
      this.play();
    } else if (this.loaded && this.playing && this.media.readyState >= 2) {
      this.fadeTo(0);
      this.next = scene;
      this.timer = setTimeout(() => this.start(scene), 150);
    } else {
      this.start(scene);
    }
  }

  dispose() {
    this.cancelSwitch();
    this.media.removeEventListener('playing', this.onPlaying);
    this.media.pause();
    this.media.removeAttribute('src');
    this.media.load();
    this.media.remove();
    this.source.disconnect();
    this.level.disconnect();
  }
}
