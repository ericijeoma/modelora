// S7.29: storage that is missing, full or forbidden never breaks the page.
import { describe, expect, it } from 'vitest';

import { DEFAULT_VOLUMES, SOUND_STORAGE_KEY, VOLUME_STORAGE_KEY, gainsOf, loadSound, loadVolumes, saveSound, saveVolumes, volumesFrom } from '../audio/settings.ts';
import { readStored, readStoredJson, writeStored, type StorageLike, type StorageSource } from './safe-storage.ts';

function memory(initial: Record<string, string> = {}): { source: StorageSource; kept: Map<string, string> } {
  const kept = new Map(Object.entries(initial));
  const storage: StorageLike = { getItem: (key) => kept.get(key) ?? null, setItem: (key, value) => { kept.set(key, value); } };
  return { source: () => storage, kept };
}

/** Storage that cannot even be reached: private mode, or a sandboxed frame. */
const forbidden: StorageSource = () => {
  throw new DOMException('The operation is insecure.', 'SecurityError');
};
/** Storage that is there, and throws on every use: full, or switched off. */
const broken: StorageSource = () => ({
  getItem: () => {
    throw new DOMException('denied', 'SecurityError');
  },
  setItem: () => {
    throw new DOMException('The quota has been exceeded.', 'QuotaExceededError');
  },
});

describe('safe storage (S7.29, 10.3)', () => {
  it('keeps and gives back text', () => {
    const { source, kept } = memory();
    expect(readStored(source, 'k')).toBeNull();
    expect(writeStored(source, 'k', 'v')).toBe(true);
    expect(kept.get('k')).toBe('v');
    expect(readStored(source, 'k')).toBe('v');
  });

  it('reads JSON, and gives null for what is not JSON', () => {
    expect(readStoredJson(memory({ k: '{"a":1}' }).source, 'k')).toEqual({ a: 1 });
    expect(readStoredJson(memory({ k: '{not json' }).source, 'k')).toBeNull();
    expect(readStoredJson(memory().source, 'k')).toBeNull();
  });

  it.each([['forbidden', forbidden], ['broken', broken]])('forgets quietly when storage is %s', (_name, source) => {
    expect(readStored(source, 'k')).toBeNull();
    expect(readStoredJson(source, 'k')).toBeNull();
    expect(writeStored(source, 'k', 'v')).toBe(false);
  });
});

describe('volume settings (S7.29, 10.3)', () => {
  it('starts from the defaults, with ambient at 15 percent (D-070)', () => {
    expect(DEFAULT_VOLUMES).toEqual({ master: 0.8, music: 0.5, ambient: 0.15, effects: 0.7 });
    expect(loadVolumes(memory().source)).toEqual(DEFAULT_VOLUMES);
    expect(loadVolumes(memory().source)).not.toBe(DEFAULT_VOLUMES);
  });

  it('saves the sliders and loads them again', () => {
    const { source, kept } = memory();
    expect(saveVolumes(source, { master: 0.5, music: 0.75, ambient: 0.25, effects: 1 })).toBe(true);
    expect(JSON.parse(kept.get(VOLUME_STORAGE_KEY) ?? '')).toEqual({ master: 0.5, music: 0.75, ambient: 0.25, effects: 1 });
    expect(loadVolumes(source)).toEqual({ master: 0.5, music: 0.75, ambient: 0.25, effects: 1 });
  });

  it.each([['forbidden', forbidden], ['broken', broken]])('works with the defaults, and does not throw, when storage is %s', (_name, source) => {
    expect(loadVolumes(source)).toEqual(DEFAULT_VOLUMES);
    expect(saveVolumes(source, { master: 0.1, music: 0.2, ambient: 0.2, effects: 0.3 })).toBe(false);
    // The sound is on by default (HG-3), and stays on when its choice cannot be kept.
    expect(loadSound(source)).toBe('on');
    expect(saveSound(source, 'off')).toBe(false);
  });

  it('makes safe whatever storage held', () => {
    expect(volumesFrom(null)).toEqual(DEFAULT_VOLUMES);
    expect(volumesFrom('loud')).toEqual(DEFAULT_VOLUMES);
    expect(volumesFrom(7)).toEqual(DEFAULT_VOLUMES);
    expect(volumesFrom({ master: 2, ambient: -1, effects: 'x' })).toEqual({ master: 1, music: DEFAULT_VOLUMES.music, ambient: 0, effects: DEFAULT_VOLUMES.effects });
    expect(volumesFrom({ master: Number.NaN, ambient: Number.POSITIVE_INFINITY })).toEqual(DEFAULT_VOLUMES);
    // Settings kept before there was a music slider come back with the music at its default.
    expect(volumesFrom({ master: 0, ambient: 0.5 })).toEqual({ master: 0, music: DEFAULT_VOLUMES.music, ambient: 0.5, effects: DEFAULT_VOLUMES.effects });
    expect(loadVolumes(memory({ [VOLUME_STORAGE_KEY]: '{"master":0.3}' }).source)).toEqual({ ...DEFAULT_VOLUMES, master: 0.3 });
    expect(loadVolumes(memory({ [VOLUME_STORAGE_KEY]: 'garbage' }).source)).toEqual(DEFAULT_VOLUMES);
  });

  it('multiplies each group by the master volume', () => {
    expect(gainsOf({ master: 0.5, music: 0.6, ambient: 0.4, effects: 1 })).toEqual({ music: 0.3, ambient: 0.2, effects: 0.5 });
    expect(gainsOf({ master: 0, music: 1, ambient: 1, effects: 1 })).toEqual({ music: 0, ambient: 0, effects: 0 });
  });

  it('keeps the sound on unless the visitor has turned it off (HG-3)', () => {
    const { source, kept } = memory();
    expect(loadSound(source)).toBe('on');
    expect(saveSound(source, 'off')).toBe(true);
    expect(kept.get(SOUND_STORAGE_KEY)).toBe('off');
    expect(loadSound(source)).toBe('off');
    saveSound(source, 'on');
    expect(loadSound(source)).toBe('on');
    expect(loadSound(memory({ [SOUND_STORAGE_KEY]: 'garbage' }).source)).toBe('on');
  });
});
