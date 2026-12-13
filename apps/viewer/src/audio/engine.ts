/**
 * The sound engine (MODELORA.md 10.3). Nothing here runs, and no audio context exists, until the
 * visitor's first click or key press on the page: `enable` is the only way in, and the page calls
 * it from inside that click (HG-3: sound on by default, as far as browsers allow). Ambient beds
 * are made in the browser from filtered noise and short tones; the interface's sounds are soft
 * tones made here too; effects and jingles are files; the music streams from files and fades from
 * one piece to the next.
 */
import { AMBIENT_KEYS, AMBIENT_RECIPES, resolveSound, type AmbientKey, type AmbientRecipe, type MusicKey, type Tone } from './manifest.ts';
import { gainsOf, type Volumes } from './settings.ts';

/** How loud each ambient bed should be just now, 0 to 1. */
export type AmbientLevels = Readonly<Record<AmbientKey, number>>;
export const SILENT: AmbientLevels = { 'amb.day': 0, 'amb.night': 0, 'amb.rain': 0, 'amb.crowd': 0 };

/** An ambient bed moves to its new loudness over this long, so nothing clicks. */
const FADE_SECONDS = 1.5;
/** One piece of music gives way to the next over this long. */
export const MUSIC_FADE_SECONDS = 3;
const NOISE_SECONDS = 2;

type Bed = { gain: GainNode; recipe: AmbientRecipe; level: number; timer: ReturnType<typeof setTimeout> | null };

export type EngineOptions = {
  /** Makes the audio context. Called once, on the visitor's press. */
  createContext: () => AudioContext;
  /** Fetches a sound file. */
  fetch: (url: string) => Promise<Response>;
  /** A number from 0 up to 1. */
  random: () => number;
  /** Where the files are. */
  base?: string;
  /** Makes the element a piece of music streams through. The browser's own by default. */
  createAudio?: (url: string) => HTMLAudioElement;
};

type Playing = { key: MusicKey; element: HTMLAudioElement; gain: GainNode };

export class SoundEngine {
  readonly #options: EngineOptions;
  #context: AudioContext | null = null;
  #ambient: GainNode | null = null;
  #effects: GainNode | null = null;
  #musicBus: GainNode | null = null;
  #music: Playing | null = null;
  /** The piece the moment asks for, remembered while the sound is off. */
  #wanted: MusicKey | null = null;
  readonly #beds = new Map<AmbientKey, Bed>();
  readonly #buffers = new Map<string, Promise<AudioBuffer | null>>();
  #volumes: Volumes;
  #levels: AmbientLevels = SILENT;

  constructor(options: EngineOptions, volumes: Volumes) {
    this.#options = options;
    this.#volumes = volumes;
  }

  get enabled(): boolean {
    return this.#context !== null;
  }

  /** Turns the sound on. Only ever called from the visitor's press of the sound button. */
  enable(): void {
    if (this.#context !== null) return;
    const context = this.#options.createContext();
    this.#context = context;
    this.#ambient = context.createGain();
    this.#effects = context.createGain();
    this.#musicBus = context.createGain();
    this.#ambient.connect(context.destination);
    this.#effects.connect(context.destination);
    this.#musicBus.connect(context.destination);
    this.setVolumes(this.#volumes);

    const noise = context.createBuffer(1, Math.floor(context.sampleRate * NOISE_SECONDS), context.sampleRate);
    const samples = noise.getChannelData(0);
    for (let index = 0; index < samples.length; index += 1) samples[index] = this.#options.random() * 2 - 1;

    for (const key of AMBIENT_KEYS) {
      const recipe = AMBIENT_RECIPES[key];
      const source = context.createBufferSource();
      source.buffer = noise;
      source.loop = true;
      const filter = context.createBiquadFilter();
      filter.type = recipe.noise.filter;
      filter.frequency.value = recipe.noise.frequency;
      filter.Q.value = recipe.noise.q;
      const gain = context.createGain();
      gain.gain.value = 0;
      source.connect(filter).connect(gain).connect(this.#ambient);
      source.start();
      this.#beds.set(key, { gain, recipe, level: 0, timer: null });
    }
    this.setAmbient(this.#levels);
    void context.resume().then(undefined, () => undefined);
    if (this.#wanted !== null) this.setMusic(this.#wanted);
  }

  /** Turns the sound off and lets go of the audio context. */
  disable(): void {
    const context = this.#context;
    if (context === null) return;
    for (const bed of this.#beds.values()) if (bed.timer !== null) clearTimeout(bed.timer);
    this.#beds.clear();
    this.#buffers.clear();
    if (this.#music !== null) this.#music.element.pause();
    this.#music = null;
    this.#context = null;
    this.#ambient = null;
    this.#effects = null;
    this.#musicBus = null;
    void context.close().then(undefined, () => undefined);
  }

  setVolumes(volumes: Volumes): void {
    this.#volumes = volumes;
    const gains = gainsOf(volumes);
    if (this.#ambient !== null) this.#ambient.gain.value = gains.ambient;
    if (this.#effects !== null) this.#effects.gain.value = gains.effects;
    if (this.#musicBus !== null) this.#musicBus.gain.value = gains.music;
  }

  /** The piece playing, or null. */
  get music(): MusicKey | null {
    return this.#music?.key ?? null;
  }

  /**
   * Plays a piece of music in a loop, fading out the one before. The same piece again changes
   * nothing. Remembered while the sound is off, and started when it comes on.
   */
  setMusic(key: MusicKey | null): void {
    this.#wanted = key;
    const context = this.#context;
    const bus = this.#musicBus;
    if (context === null || bus === null || (this.#music !== null && this.#music.key === key)) return;
    const before = this.#music;
    this.#music = null;
    const now = context.currentTime;
    if (before !== null) {
      before.gain.gain.cancelScheduledValues(now);
      before.gain.gain.setValueAtTime(before.gain.gain.value, now);
      before.gain.gain.linearRampToValueAtTime(0, now + MUSIC_FADE_SECONDS);
      setTimeout(() => {
        before.element.pause();
      }, MUSIC_FADE_SECONDS * 1000 + 100);
    }
    if (key === null) return;
    const source = resolveSound(key);
    if (source.kind !== 'music') return;
    const url = `${this.#options.base ?? '/audio/'}${source.file}`;
    const element = (this.#options.createAudio ?? ((address: string) => new Audio(address)))(url);
    element.loop = true;
    element.preload = 'auto';
    const gain = context.createGain();
    gain.gain.setValueAtTime(0, now);
    gain.gain.linearRampToValueAtTime(1, now + MUSIC_FADE_SECONDS);
    context.createMediaElementSource(element).connect(gain).connect(bus);
    this.#music = { key, element, gain };
    // A piece that cannot be played is silence, not an error.
    void element.play().then(undefined, () => undefined);
  }

  /** Sets how loud each ambient bed is. Remembered while the sound is off. */
  setAmbient(levels: AmbientLevels): void {
    this.#levels = levels;
    const context = this.#context;
    if (context === null) return;
    for (const [key, bed] of this.#beds) {
      const level = Math.min(1, Math.max(0, levels[key]));
      if (level === bed.level) continue;
      bed.level = level;
      bed.gain.gain.cancelScheduledValues(context.currentTime);
      bed.gain.gain.linearRampToValueAtTime(level * bed.recipe.noise.gain, context.currentTime + FADE_SECONDS);
      if (level > 0 && bed.timer === null) this.#voice(key);
    }
  }

  /** Plays an effect or a jingle once. Does nothing while the sound is off. */
  play(key: string): void {
    const context = this.#context;
    const effects = this.#effects;
    if (context === null || effects === null) return;
    const source = resolveSound(key);
    if (source.kind === 'tone') {
      this.#tone(source.tone, context, effects);
      return;
    }
    if (source.kind !== 'files') return;
    const variant = source.variants[Math.floor(this.#options.random() * source.variants.length)] ?? source.variants[0];
    if (variant === undefined) return;
    void this.#buffer(variant.file).then((buffer) => {
      // The sound may have been turned off while the file was on its way.
      if (buffer === null || this.#context !== context) return;
      const node = context.createBufferSource();
      node.buffer = buffer;
      node.playbackRate.value = variant.rate ?? 1;
      node.connect(effects);
      node.start();
    });
  }

  /** A sound file, decoded. Null when it cannot be had: a missing sound is silence, not an error. */
  #buffer(file: string): Promise<AudioBuffer | null> {
    const known = this.#buffers.get(file);
    if (known !== undefined) return known;
    const context = this.#context;
    if (context === null) return Promise.resolve(null);
    const loading = Promise.allSettled([this.#options.fetch(`${this.#options.base ?? '/audio/'}${file}`).then(async (response) => (response.ok ? context.decodeAudioData(await response.arrayBuffer()) : null))]).then(([outcome]) =>
      outcome.status === 'fulfilled' ? outcome.value : null,
    );
    this.#buffers.set(file, loading);
    return loading;
  }

  /** A soft tone: each note a sine that swells in over a few milliseconds and dies away smoothly. */
  #tone(tone: Tone, context: AudioContext, into: GainNode): void {
    for (const note of tone.notes) {
      const start = context.currentTime + note.atMs / 1000;
      const end = start + note.lengthMs / 1000;
      const oscillator = context.createOscillator();
      oscillator.type = 'sine';
      oscillator.frequency.value = note.frequency;
      const gain = context.createGain();
      gain.gain.setValueAtTime(0, start);
      gain.gain.linearRampToValueAtTime(tone.gain, start + 0.008);
      gain.gain.linearRampToValueAtTime(tone.gain * 0.35, start + (end - start) * 0.4);
      gain.gain.linearRampToValueAtTime(0, end);
      oscillator.connect(gain).connect(into);
      oscillator.start(start);
      oscillator.stop(end + 0.02);
    }
  }

  /** The sparse voice of a bed: bird chirps by day, cricket pulses by night. */
  #voice(key: AmbientKey): void {
    const bed = this.#beds.get(key);
    const voice = bed?.recipe.voice ?? null;
    if (bed === undefined || voice === null) return;
    const [least, most] = voice.everyMs;
    bed.timer = setTimeout(() => {
      bed.timer = null;
      const context = this.#context;
      const ambient = this.#ambient;
      if (context === null || ambient === null || bed.level <= 0) return;
      for (let pulse = 0; pulse < voice.pulses; pulse += 1) {
        const start = context.currentTime + (pulse * voice.lengthMs * 1.6) / 1000;
        const tone = context.createOscillator();
        tone.type = 'sine';
        tone.frequency.value = voice.frequency * (0.92 + this.#options.random() * 0.16);
        const gain = context.createGain();
        gain.gain.setValueAtTime(0, start);
        gain.gain.linearRampToValueAtTime(voice.gain * bed.level, start + 0.01);
        gain.gain.linearRampToValueAtTime(0, start + voice.lengthMs / 1000);
        tone.connect(gain).connect(ambient);
        tone.start(start);
        tone.stop(start + voice.lengthMs / 1000 + 0.02);
      }
      this.#voice(key);
    }, least + this.#options.random() * (most - least));
  }
}

/** How loud each bed should be, from the hour's ambience and what is near the camera. */
export function ambientLevels(input: { night: boolean; rain: boolean; crowd: number }): AmbientLevels {
  return { 'amb.day': input.night ? 0 : 1, 'amb.night': input.night ? 1 : 0, 'amb.rain': input.rain ? 1 : 0, 'amb.crowd': Math.min(1, Math.max(0, input.crowd)) };
}
