/**
 * The sound manifest (MODELORA.md 10.3): each key leads to files under `public/audio/`, or to a
 * generator that makes the sound in the browser. Effects and jingles are from Kenney's CC0 packs;
 * the music (HG-3) is Kevin MacLeod's, under CC BY 4.0. Each pack's licence lies beside its files
 * and is listed in `docs/CREDITS.md`.
 *
 * At HG-3 the owner found the interface sounds too sharp: a click, and a panel opening and
 * closing, are now soft rounded tones made in the browser, low and short, with nothing in them
 * above a few hundred hertz but a quiet overtone.
 */
import { JOBS, TOWN_MOODS, type Job, type TownMood } from '@modelora/contracts/published';
import { compareText } from '../order.ts';

export type AmbientKey = 'amb.day' | 'amb.night' | 'amb.rain' | 'amb.crowd';
export const AMBIENT_KEYS: readonly AmbientKey[] = ['amb.day', 'amb.night', 'amb.rain', 'amb.crowd'];

/** How an ambient bed is made (10.3): filtered noise, and for some a sparse voice on top. */
export type AmbientRecipe = {
  /** The band of the noise that is let through, in hertz, and how loud it is at its fullest. */
  noise: { filter: 'lowpass' | 'bandpass' | 'highpass'; frequency: number; q: number; gain: number };
  /** Short tones now and then: chirps by day, cricket pulses by night. */
  voice: { frequency: number; everyMs: [number, number]; lengthMs: number; gain: number; pulses: number } | null;
};

export const AMBIENT_RECIPES: Readonly<Record<AmbientKey, AmbientRecipe>> = {
  // Soft wind plus sparse bird chirps.
  'amb.day': { noise: { filter: 'lowpass', frequency: 420, q: 0.4, gain: 0.1 }, voice: { frequency: 2600, everyMs: [2500, 7000], lengthMs: 90, gain: 0.05, pulses: 2 } },
  // Low wind plus cricket pulses.
  'amb.night': { noise: { filter: 'lowpass', frequency: 220, q: 0.4, gain: 0.08 }, voice: { frequency: 4300, everyMs: [600, 1400], lengthMs: 40, gain: 0.025, pulses: 3 } },
  // Filtered noise.
  'amb.rain': { noise: { filter: 'highpass', frequency: 1800, q: 0.3, gain: 0.14 }, voice: null },
  // Band-passed noise that swells with the count of townsfolk near the camera.
  'amb.crowd': { noise: { filter: 'bandpass', frequency: 650, q: 0.8, gain: 0.16 }, voice: null },
};

/** The murmur begins when more than this many townsfolk are near the camera (10.3). */
export const CROWD_THRESHOLD = 8;
/** At this many it is as loud as it gets. */
export const CROWD_FULL = 40;

/** How loud the crowd is, 0 to 1, for a number of townsfolk near the camera. */
export function crowdLevel(count: number): number {
  if (count <= CROWD_THRESHOLD) return 0;
  return Math.min(1, (count - CROWD_THRESHOLD) / (CROWD_FULL - CROWD_THRESHOLD));
}

type SoundFile = { file: string; rate?: number };

/** A soft tone: notes played one after another, each a sine that swells in quickly and dies away. */
export type Tone = { notes: readonly { frequency: number; atMs: number; lengthMs: number }[]; gain: number };

export type SoundSource =
  | { kind: 'generated'; recipe: AmbientRecipe }
  | { kind: 'files'; variants: readonly SoundFile[] }
  | { kind: 'tone'; tone: Tone }
  | { kind: 'music'; file: string };

/** The interface (HG-3): a soft tap, a rising pair of notes for opening, a falling pair for closing. */
export const UI_TONES: Readonly<Record<'sfx.ui.click' | 'sfx.ui.open' | 'sfx.ui.close', Tone>> = {
  'sfx.ui.click': { notes: [{ frequency: 520, atMs: 0, lengthMs: 70 }], gain: 0.16 },
  'sfx.ui.open': { notes: [{ frequency: 440, atMs: 0, lengthMs: 110 }, { frequency: 659, atMs: 70, lengthMs: 150 }], gain: 0.11 },
  'sfx.ui.close': { notes: [{ frequency: 587, atMs: 0, lengthMs: 110 }, { frequency: 392, atMs: 70, lengthMs: 160 }], gain: 0.1 },
};

/** The music (HG-3): one piece for each kind of moment, played in a loop and faded from one to the next. */
export const MUSIC_KEYS = ['music.day', 'music.night', 'music.festive', 'music.tense', 'music.unrest', 'music.mourning', 'music.indoors'] as const;
export type MusicKey = (typeof MUSIC_KEYS)[number];
const MUSIC_PACK = 'kevin-macleod-music';
export const MUSIC: Readonly<Record<MusicKey, string>> = {
  'music.day': `${MUSIC_PACK}/village-consort.ogg`,
  'music.night': `${MUSIC_PACK}/teller-of-the-tales.ogg`,
  'music.festive': `${MUSIC_PACK}/master-of-the-feast.ogg`,
  'music.tense': `${MUSIC_PACK}/lord-of-the-land.ogg`,
  'music.unrest': `${MUSIC_PACK}/master-disorder.ogg`,
  'music.mourning': `${MUSIC_PACK}/heavy-heart.ogg`,
  'music.indoors': `${MUSIC_PACK}/suonatore-di-liuto.ogg`,
};

/** Which piece fits a moment: the town's mood first, then being inside a building, then the time of day. */
export function musicFor(moment: { mood: TownMood; festival: boolean; night: boolean; indoors: boolean }): MusicKey {
  if (moment.mood === 'mourning') return 'music.mourning';
  if (moment.mood === 'unrest') return 'music.unrest';
  if (moment.mood === 'festive' || moment.festival) return 'music.festive';
  if (moment.mood === 'tense') return 'music.tense';
  if (moment.indoors) return 'music.indoors';
  return moment.night ? 'music.night' : 'music.day';
}

const INTERFACE = 'kenney-interface-sounds';
const RPG = 'kenney-rpg-audio';
const JINGLES = 'kenney-music-jingles';
const files = (pack: string, ...names: string[]): SoundFile[] => names.map((name) => ({ file: `${pack}/${name}.ogg` }));

const WORK: Readonly<Record<Job, SoundFile[]>> = {
  builder: files(RPG, 'chop', 'metalPot1', 'creak1'),
  scholar: files(RPG, 'bookFlip1', 'bookFlip2', 'bookFlip3'),
  teacher: files(RPG, 'bookOpen', 'bookClose', 'bookPlace1'),
  painter: files(RPG, 'cloth1', 'cloth2', 'cloth3'),
  bard: files(INTERFACE, 'pluck_001', 'pluck_002', 'glass_001'),
  courier: files(RPG, 'footstep00', 'footstep01', 'footstep02'),
  merchant: files(RPG, 'handleCoins', 'handleCoins2', 'handleSmallLeather'),
  scribe: files(INTERFACE, 'scratch_001', 'scratch_002', 'scratch_003'),
  healer: files(RPG, 'cloth4', 'clothBelt', 'clothBelt2'),
  clerk: files(RPG, 'bookPlace2', 'bookPlace3', 'metalClick'),
};

const JINGLE: Readonly<Record<TownMood, SoundFile[]>> = {
  festive: files(JINGLES, 'jingles_STEEL00'),
  tense: files(JINGLES, 'jingles_PIZZA05'),
  mourning: files(JINGLES, 'jingles_SAX07'),
  calm: files(JINGLES, 'jingles_PIZZA00'),
  unrest: files(JINGLES, 'jingles_NES09'),
};

const FIXED: Readonly<Record<string, SoundFile[]>> = {
  'sfx.bell.hour': files(INTERFACE, 'bong_001'),
  // The same bell, struck low and slow.
  'sfx.bell.funeral': [{ file: `${INTERFACE}/bong_001.ogg`, rate: 0.55 }],
  'sfx.arrive': files(RPG, 'doorOpen_1'),
  'sfx.cheer': files(INTERFACE, 'confirmation_002'),
  'sfx.argue': files(INTERFACE, 'error_004'),
  'jingle.episode': files(JINGLES, 'jingles_SAX00'),
};

export function workKey(job: Job): string {
  return `sfx.work.${job}`;
}

export function jingleKey(mood: TownMood): string {
  return `jingle.${mood}`;
}

/** Every sound key of 10.3, and the music. */
export function allSoundKeys(): string[] {
  return [...AMBIENT_KEYS, ...Object.keys(FIXED), ...Object.keys(UI_TONES), ...JOBS.map(workKey), ...TOWN_MOODS.map(jingleKey), ...MUSIC_KEYS];
}

export class UnknownSoundKeyError extends Error {
  override readonly name = 'UnknownSoundKeyError';
}

/** Where a sound comes from. */
export function resolveSound(key: string): SoundSource {
  const ambient = AMBIENT_RECIPES[key as AmbientKey] as AmbientRecipe | undefined;
  if (ambient !== undefined) return { kind: 'generated', recipe: ambient };
  const fixed = FIXED[key];
  if (fixed !== undefined) return { kind: 'files', variants: fixed };
  if (key in UI_TONES) return { kind: 'tone', tone: UI_TONES[key as keyof typeof UI_TONES] };
  if (key in MUSIC) return { kind: 'music', file: MUSIC[key as MusicKey] };
  const [family, group, name] = key.split('.');
  if (family === 'sfx' && group === 'work' && name !== undefined && name in WORK) return { kind: 'files', variants: WORK[name as Job] };
  if (family === 'jingle' && group !== undefined && group in JINGLE) return { kind: 'files', variants: JINGLE[group as TownMood] };
  throw new UnknownSoundKeyError(`no sound for the key "${key}"`);
}

/** Every file the manifest names, once each. */
export function allSoundFiles(): string[] {
  const named = new Set<string>();
  for (const key of allSoundKeys()) {
    const source = resolveSound(key);
    if (source.kind === 'files') for (const variant of source.variants) named.add(variant.file);
    if (source.kind === 'music') named.add(source.file);
  }
  return [...named].sort(compareText);
}
