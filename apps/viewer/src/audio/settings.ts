/**
 * Volume settings (MODELORA.md 10.3): master, music, ambient and effects, kept in the browser,
 * and whether the sound is on. When storage fails the sliders work all the same, and simply
 * forget.
 *
 * At HG-3 the owner asked for sound on by default. Browsers let no page make a sound before the
 * visitor has clicked or pressed a key on it, so "on" means: the sound starts at the visitor's
 * first click or key press anywhere on the page, unless they have turned it off before.
 */
import { readStored, readStoredJson, writeStored, type StorageSource } from '../storage/safe-storage.ts';

export type Volumes = { master: number; music: number; ambient: number; effects: number };
export const DEFAULT_VOLUMES: Volumes = { master: 0.8, music: 0.5, ambient: 0.6, effects: 0.7 };
export const VOLUME_STORAGE_KEY = 'modelora.volumes.v1';
/** "off" once the visitor has turned the sound off; anything else, or nothing, is on. */
export const SOUND_STORAGE_KEY = 'modelora.sound.v1';

/** Whether the sound is to be on: it is, unless the visitor has turned it off (HG-3). */
export function loadSoundOn(storage: StorageSource): boolean {
  return readStored(storage, SOUND_STORAGE_KEY) !== 'off';
}

export function saveSoundOn(storage: StorageSource, on: boolean): boolean {
  return writeStored(storage, SOUND_STORAGE_KEY, on ? 'on' : 'off');
}

const level = (value: unknown, fallback: number): number => (typeof value === 'number' && Number.isFinite(value) ? Math.min(1, Math.max(0, value)) : fallback);

/** What storage held, made safe: anything missing or malformed falls back to the default. */
export function volumesFrom(stored: unknown): Volumes {
  if (typeof stored !== 'object' || stored === null) return { ...DEFAULT_VOLUMES };
  const record = stored as Record<string, unknown>;
  return { master: level(record.master, DEFAULT_VOLUMES.master), music: level(record.music, DEFAULT_VOLUMES.music), ambient: level(record.ambient, DEFAULT_VOLUMES.ambient), effects: level(record.effects, DEFAULT_VOLUMES.effects) };
}

export function loadVolumes(storage: StorageSource): Volumes {
  return volumesFrom(readStoredJson(storage, VOLUME_STORAGE_KEY));
}

/** Saves the volumes. Returns whether they were kept. */
export function saveVolumes(storage: StorageSource, volumes: Volumes): boolean {
  return writeStored(storage, VOLUME_STORAGE_KEY, JSON.stringify(volumesFrom(volumes)));
}

/** The gain of each group as it reaches the speakers. */
export function gainsOf(volumes: Volumes): { music: number; ambient: number; effects: number } {
  return { music: volumes.master * volumes.music, ambient: volumes.master * volumes.ambient, effects: volumes.master * volumes.effects };
}
