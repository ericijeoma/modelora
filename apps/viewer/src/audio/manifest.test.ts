// S7.28: every sound key of Section 10.3 resolves to a file or a generator.
import { JOBS, TOWN_MOODS } from '@modelora/contracts/published';
import { describe, expect, it } from 'vitest';

import { compareText } from '../order.ts';
import { AMBIENT_KEYS, CROWD_FULL, CROWD_THRESHOLD, MUSIC, MUSIC_KEYS, UI_TONES, UnknownSoundKeyError, allSoundFiles, allSoundKeys, crowdLevel, jingleKey, musicFor, resolveSound, workKey } from './manifest.ts';

/** The keys of the table in Section 10.3, written out. */
const SPEC_KEYS = [
  'amb.day', 'amb.night', 'amb.rain', 'amb.crowd',
  'sfx.bell.hour', 'sfx.arrive', 'sfx.cheer', 'sfx.bell.funeral', 'sfx.argue',
  'sfx.ui.click', 'sfx.ui.open', 'sfx.ui.close',
  'jingle.festive', 'jingle.tense', 'jingle.mourning', 'jingle.calm', 'jingle.unrest', 'jingle.episode',
  ...JOBS.map((job) => `sfx.work.${job}`),
];
/** The music asked for at HG-3: a piece for each kind of moment. */
const MUSIC_SPEC = ['music.day', 'music.night', 'music.festive', 'music.tense', 'music.unrest', 'music.mourning', 'music.indoors'];
const UI_KEYS = ['sfx.ui.click', 'sfx.ui.open', 'sfx.ui.close'];


/** Where a sound should come from: the ambient beds are generated, the interface tones synthesised, the rest are files. */
function expectedKind(key: string): 'generated' | 'tone' | 'files' {
  if (AMBIENT_KEYS.includes(key as (typeof AMBIENT_KEYS)[number])) return 'generated';
  if (UI_KEYS.includes(key)) return 'tone';
  return 'files';
}

describe('the sound manifest (S7.28, 10.3)', () => {
  it('lists every key of Section 10.3 and the music, and no other', () => {
    expect(allSoundKeys().toSorted(compareText)).toEqual([...SPEC_KEYS, ...MUSIC_SPEC].toSorted(compareText));
    expect([...MUSIC_KEYS]).toEqual(MUSIC_SPEC);
    expect(new Set(allSoundKeys()).size).toBe(allSoundKeys().length);
  });

  it('resolves every key to a file or a generator', () => {
    for (const key of SPEC_KEYS) {
      const source = resolveSound(key);
      if (source.kind === 'generated') {
        expect(source.recipe.noise.gain).toBeGreaterThan(0);
        expect(source.recipe.noise.frequency).toBeGreaterThan(0);
      } else if (source.kind === 'tone') {
        expect(source.tone.notes.length).toBeGreaterThan(0);
      } else if (source.kind === 'files') {
        expect(source.variants.length).toBeGreaterThan(0);
        for (const variant of source.variants) expect(variant.file).toMatch(/^kenney-[a-z-]+\/\w+\.ogg$/);
      } else {
        throw new Error(`${key} is not a sound of Section 10.3`);
      }
    }
  });

  it('generates the four ambient beds in the browser, and takes everything else from files', () => {
    for (const key of SPEC_KEYS) expect(resolveSound(key).kind).toBe(expectedKind(key));
    // Wind with a sparse voice by day and by night; plain noise for rain and the crowd.
    expect(resolveSound('amb.day')).toMatchObject({ recipe: { voice: { pulses: 2 } } });
    expect(resolveSound('amb.night')).toMatchObject({ recipe: { voice: { pulses: 3 } } });
    expect(resolveSound('amb.rain')).toMatchObject({ recipe: { voice: null } });
    expect(resolveSound('amb.crowd')).toMatchObject({ recipe: { noise: { filter: 'bandpass' }, voice: null } });
  });

  it('has at least 3 variants of the work sound of every job', () => {
    for (const job of JOBS) {
      const source = resolveSound(workKey(job));
      expect(source.kind).toBe('files');
      if (source.kind === 'files') expect(new Set(source.variants.map((variant) => variant.file)).size).toBeGreaterThanOrEqual(3);
    }
  });

  it('has a jingle for every town mood', () => {
    for (const mood of TOWN_MOODS) expect(resolveSound(jingleKey(mood)).kind).toBe('files');
    expect(jingleKey('festive')).toBe('jingle.festive');
    expect(workKey('bard')).toBe('sfx.work.bard');
  });

  it('strikes the funeral bell lower and slower than the hour bell', () => {
    const hour = resolveSound('sfx.bell.hour');
    const funeral = resolveSound('sfx.bell.funeral');
    expect(hour.kind === 'files' && hour.variants[0]?.rate).toBeUndefined();
    expect(funeral.kind).toBe('files');
    expect(funeral.kind === 'files' ? funeral.variants[0]?.rate : undefined).toBeCloseTo(0.55, 12);
  });

  it('refuses a key it does not know', () => {
    for (const key of ['sfx.work.dragon', 'jingle.sleepy', 'amb.wind', 'sfx', '', 'sfx.work', 'music.theme', 'jingle']) expect(() => resolveSound(key)).toThrow(UnknownSoundKeyError);
  });

  it('names every file once', () => {
    const files = allSoundFiles();
    expect(new Set(files).size).toBe(files.length);
    expect(files).toEqual(files.toSorted(compareText));
    expect(files).toContain('kenney-interface-sounds/bong_001.ogg');
    expect(files.length).toBeGreaterThan(30);
  });

  it('swells the crowd with the count of townsfolk near the camera, from 8 up', () => {
    expect([CROWD_THRESHOLD, CROWD_FULL]).toEqual([8, 40]);
    expect([0, 8].map(crowdLevel)).toEqual([0, 0]);
    expect(crowdLevel(9)).toBeCloseTo(1 / 32, 9);
    expect(crowdLevel(24)).toBe(0.5);
    expect([40, 200].map(crowdLevel)).toEqual([1, 1]);
  });
});

describe('the sounds asked for at HG-3', () => {
  it('makes the interface sounds soft: low sine notes, short, and quiet', () => {
    for (const key of UI_KEYS) {
      const source = resolveSound(key);
      if (source.kind !== 'tone') throw new Error(`${key} is not a tone`);
      for (const note of source.tone.notes) {
        // Nothing shrill: every note below 700 hertz, none longer than a fifth of a second.
        expect(note.frequency).toBeLessThan(700);
        expect(note.lengthMs).toBeLessThanOrEqual(200);
      }
      expect(source.tone.gain).toBeLessThanOrEqual(0.2);
    }
    // Opening rises; closing falls.
    const pitches = (key: keyof typeof UI_TONES): number[] => UI_TONES[key].notes.map((note) => note.frequency);
    const [openFirst = 0, openLast = 0] = pitches('sfx.ui.open');
    const [closeFirst = 0, closeLast = 0] = pitches('sfx.ui.close');
    expect(openLast).toBeGreaterThan(openFirst);
    expect(closeLast).toBeLessThan(closeFirst);
  });

  it('streams a piece of music for each kind of moment', () => {
    for (const key of MUSIC_KEYS) expect(resolveSound(key)).toEqual({ kind: 'music', file: MUSIC[key] });
    expect(new Set(Object.values(MUSIC)).size).toBe(MUSIC_KEYS.length);
    for (const file of Object.values(MUSIC)) expect(file).toMatch(/^kevin-macleod-music\/[a-z-]+\.ogg$/);
  });

  it('chooses the music by the mood first, then by being indoors, then by the time of day', () => {
    const calm = { mood: 'calm' as const, festival: false, night: false, indoors: false };
    expect(musicFor(calm)).toBe('music.day');
    expect(musicFor({ ...calm, night: true })).toBe('music.night');
    expect(musicFor({ ...calm, indoors: true, night: true })).toBe('music.indoors');
    expect(musicFor({ ...calm, festival: true })).toBe('music.festive');
    expect(musicFor({ ...calm, mood: 'festive' })).toBe('music.festive');
    expect(musicFor({ ...calm, mood: 'tense', indoors: true })).toBe('music.tense');
    expect(musicFor({ ...calm, mood: 'unrest', festival: true })).toBe('music.unrest');
    expect(musicFor({ ...calm, mood: 'mourning', festival: true, indoors: true })).toBe('music.mourning');
  });
});
