// S7.27: no sound, and no audio context, until the visitor presses the sound button.
import { describe, expect, it, vi } from 'vitest';

import { MUSIC_FADE_SECONDS, SILENT, SoundEngine, ambientLevels } from './engine.ts';
import { DEFAULT_VOLUMES } from './settings.ts';

type Ramp = { value: number; at: number };

function param(initial = 0) {
  return {
    value: initial,
    ramps: [] as Ramp[],
    cancelled: 0,
    cancelScheduledValues() { this.cancelled += 1; },
    linearRampToValueAtTime(value: number, at: number) { this.ramps.push({ value, at }); },
    setValueAtTime(value: number, at: number) { this.ramps.push({ value, at }); },
  };
}

/** Enough of an audio context to see what the engine builds and plays. */
function fakeContext() {
  const made = { streams: [] as { element: unknown; to: unknown[] }[], gains: [] as ReturnType<typeof gain>[], filters: [] as { type: string; frequency: ReturnType<typeof param>; Q: ReturnType<typeof param> }[], sources: [] as ReturnType<typeof source>[], tones: [] as { type: string; frequency: ReturnType<typeof param>; started: number[]; stopped: number[] }[], decoded: 0, resumed: 0, closed: 0 };
  const connectable = <T extends object>(node: T): T & { connect: <N>(next: N) => N; to: unknown[] } => {
    const to: unknown[] = [];
    return Object.assign(node, { to, connect: <N,>(next: N): N => { to.push(next); return next; } });
  };
  function gain() { return connectable({ gain: param(1) }); }
  function source() { return connectable({ buffer: null, loop: false, playbackRate: param(1), started: 0, start() { this.started += 1; } }); }
  const context = {
    sampleRate: 100,
    currentTime: 10,
    destination: { name: 'speakers' },
    createGain: () => { const node = gain(); made.gains.push(node); return node; },
    createBuffer: (_channels: number, length: number) => { const samples = new Float32Array(length); return { getChannelData: () => samples, length }; },
    createBufferSource: () => { const node = source(); made.sources.push(node); return node; },
    createBiquadFilter: () => { const node = connectable({ type: '', frequency: param(), Q: param() }); made.filters.push(node); return node; },
    createOscillator: () => { const node = connectable({ type: '', frequency: param(), started: [] as number[], stopped: [] as number[], start(at: number) { this.started.push(at); }, stop(at: number) { this.stopped.push(at); } }); made.tones.push(node); return node; },
    createMediaElementSource: (element: unknown) => { const node = connectable({ element }); made.streams.push(node); return node; },
    decodeAudioData: (data: ArrayBuffer) => { made.decoded += 1; return Promise.resolve({ decoded: data.byteLength }); },
    resume: () => { made.resumed += 1; return Promise.resolve(); },
    close: () => { made.closed += 1; return Promise.resolve(); },
  };
  return { context: context as unknown as AudioContext, made };
}

function setup(fetchOk = true) {
  const fake = fakeContext();
  let contexts = 0;
  const fetched: string[] = [];
  const audios: { url: string; loop: boolean; playing: number; paused: number }[] = [];
  const engine = new SoundEngine(
    {
      createContext: () => { contexts += 1; return fake.context; },
      fetch: (url) => { fetched.push(url); return Promise.resolve(new Response(new ArrayBuffer(8), { status: fetchOk ? 200 : 404 })); },
      random: () => 0.5,
      createAudio: (url) => {
        const element = { url, loop: false, preload: '', playing: 0, paused: 0, play() { this.playing += 1; return Promise.resolve(); }, pause() { this.paused += 1; } };
        audios.push(element);
        return element as unknown as HTMLAudioElement;
      },
    },
    { master: 0.5, music: 0.6, ambient: 0.4, effects: 1 },
  );
  return { engine, made: fake.made, fetched, audios, contexts: () => contexts };
}

/** Gives queued microtasks `turns` turns, each after the one before. */
async function drainMicrotasks(turns: number): Promise<void> {
  if (turns === 0) return;
  await Promise.resolve();
  await drainMicrotasks(turns - 1);
}

/** Lets every promise that is ready run: five microtask turns, then a turn of the event loop. */
const settle = async (): Promise<void> => {
  await drainMicrotasks(5);
  await new Promise((resolve) => setTimeout(resolve, 0));
};

describe('the sound engine (S7.27, 10.3)', () => {
  it('makes no audio context, and plays nothing, until it is enabled', async () => {
    const { engine, fetched, contexts } = setup();
    expect(engine.enabled).toBe(false);
    engine.play('sfx.bell.hour');
    engine.setAmbient(ambientLevels({ night: false, rain: true, crowd: 1 }));
    engine.setVolumes(DEFAULT_VOLUMES);
    engine.disable();
    await settle();
    expect(contexts()).toBe(0);
    expect(fetched).toEqual([]);
  });

  it('builds the four ambient beds from filtered noise when the visitor turns the sound on', () => {
    const { engine, made, contexts } = setup();
    engine.enable();
    expect([engine.enabled, contexts(), made.resumed]).toEqual([true, 1, 1]);
    expect(made.filters.map((filter) => [filter.type, filter.frequency.value])).toEqual([['lowpass', 420], ['lowpass', 220], ['highpass', 1800], ['bandpass', 650]]);
    expect(made.sources).toHaveLength(4);
    expect(made.sources.every((source) => source.loop && source.started === 1)).toBe(true);
    // Three group gains (ambient, effects and music) and one for each bed, each bed silent to begin with.
    expect(made.gains).toHaveLength(7);
    expect(made.gains.slice(3).map((gain) => gain.gain.value)).toEqual([0, 0, 0, 0]);
    // Enabling twice makes nothing twice.
    engine.enable();
    expect([contexts(), made.sources.length]).toEqual([1, 4]);
  });

  it('sets the group volumes: each is its slider times the master', () => {
    const { engine, made } = setup();
    engine.enable();
    expect([made.gains[0]?.gain.value, made.gains[1]?.gain.value, made.gains[2]?.gain.value]).toEqual([0.2, 0.5, 0.3]);
    engine.setVolumes({ master: 1, music: 0.75, ambient: 0.25, effects: 0 });
    expect([made.gains[0]?.gain.value, made.gains[1]?.gain.value, made.gains[2]?.gain.value]).toEqual([0.25, 0, 0.75]);
  });

  it('fades each ambient bed to its level, and remembers levels set while the sound was off', () => {
    const { engine, made } = setup();
    engine.setAmbient(ambientLevels({ night: true, rain: true, crowd: 0.5 }));
    engine.enable();
    // Order of the beds: day, night, rain, crowd. Each fades over a second and a half from now.
    const ramps = made.gains.slice(3).map((gain) => gain.gain.ramps.at(-1));
    expect(ramps).toEqual([undefined, { value: 0.08, at: 11.5 }, { value: 0.14, at: 11.5 }, { value: 0.08, at: 11.5 }]);
    // The same levels again schedule nothing more.
    engine.setAmbient(ambientLevels({ night: true, rain: true, crowd: 0.5 }));
    expect(made.gains[4]?.gain.ramps).toHaveLength(1);
    // Day breaks: night fades out, day fades in.
    engine.setAmbient(ambientLevels({ night: false, rain: false, crowd: 0 }));
    expect(made.gains.slice(3).map((gain) => gain.gain.ramps.at(-1)?.value)).toEqual([0.1, 0, 0, 0]);
    engine.disable();
  });

  it('works out the levels of the beds from the hour and what is near the camera', () => {
    expect(ambientLevels({ night: false, rain: false, crowd: 0 })).toEqual({ 'amb.day': 1, 'amb.night': 0, 'amb.rain': 0, 'amb.crowd': 0 });
    expect(ambientLevels({ night: true, rain: true, crowd: 0.4 })).toEqual({ 'amb.day': 0, 'amb.night': 1, 'amb.rain': 1, 'amb.crowd': 0.4 });
    expect(ambientLevels({ night: true, rain: false, crowd: 7 })['amb.crowd']).toBe(1);
    expect(ambientLevels({ night: true, rain: false, crowd: -1 })['amb.crowd']).toBe(0);
    expect(SILENT).toEqual({ 'amb.day': 0, 'amb.night': 0, 'amb.rain': 0, 'amb.crowd': 0 });
  });

  it('plays an effect from its file, fetched and decoded once', async () => {
    const { engine, made, fetched } = setup();
    engine.enable();
    engine.play('sfx.bell.hour');
    await settle();
    expect(fetched).toEqual(['/audio/kenney-interface-sounds/bong_001.ogg']);
    expect(made.sources).toHaveLength(5);
    expect(made.sources[4]).toMatchObject({ started: 1, loop: false, buffer: { decoded: 8 } });
    expect(made.sources[4]?.playbackRate.value).toBe(1);
    // It goes out through the effects group.
    expect(made.sources[4]?.to).toEqual([made.gains[1]]);
    engine.play('sfx.bell.hour');
    await settle();
    expect([fetched.length, made.decoded, made.sources.length]).toEqual([1, 1, 6]);
  });

  it('strikes the funeral bell at its slower rate, and picks a variant of a work sound', async () => {
    const { engine, made, fetched } = setup();
    engine.enable();
    engine.play('sfx.bell.funeral');
    await settle();
    expect(made.sources[4]?.playbackRate.value).toBeCloseTo(0.55, 12);
    engine.play('sfx.work.scholar');
    await settle();
    // With the dice at one half, the second of three variants.
    expect(fetched[1]).toBe('/audio/kenney-rpg-audio/bookFlip2.ogg');
  });

  it('stays silent, without failing, when a file cannot be had or the key is an ambient bed', async () => {
    const { engine, made, fetched } = setup(false);
    engine.enable();
    engine.play('sfx.cheer');
    engine.play('amb.rain');
    await settle();
    expect(fetched).toHaveLength(1);
    expect([made.decoded, made.sources.length]).toEqual([0, 4]);
  });

  it('plays nothing that arrives after the sound was turned off, and lets go of the context', async () => {
    const { engine, made, contexts } = setup();
    engine.enable();
    engine.play('sfx.cheer');
    engine.disable();
    await settle();
    expect([engine.enabled, made.closed, made.sources.length]).toEqual([false, 1, 4]);
    // Turning it on again makes a fresh context.
    engine.enable();
    expect(contexts()).toBe(2);
    engine.disable();
  });

  it('adds the sparse voice of a bed while it is heard: chirps by day', () => {
    vi.useFakeTimers();
    const { engine, made } = setup();
    engine.enable();
    engine.setAmbient(ambientLevels({ night: false, rain: false, crowd: 0 }));
    expect(made.tones).toHaveLength(0);
    // With the dice at one half, the first chirp comes half-way between 2.5 and 7 seconds.
    vi.advanceTimersByTime(4749);
    expect(made.tones).toHaveLength(0);
    vi.advanceTimersByTime(1);
    expect(made.tones).toHaveLength(2);
    expect(made.tones[0]?.frequency.value).toBe(2600);
    expect(made.tones[0]?.started).toEqual([10]);
    expect(made.tones[1]?.started[0]).toBeCloseTo(10.144, 9);
    // And again, for as long as the bed is heard.
    vi.advanceTimersByTime(4750);
    expect(made.tones).toHaveLength(4);
    // Once the day bed is silent, its voice stops.
    engine.setAmbient(SILENT);
    vi.advanceTimersByTime(20_000);
    expect(made.tones).toHaveLength(4);
    engine.disable();
    vi.useRealTimers();
  });

  it('stops every voice when the sound is turned off', () => {
    vi.useFakeTimers();
    const { engine, made } = setup();
    engine.enable();
    engine.setAmbient(ambientLevels({ night: true, rain: false, crowd: 0 }));
    engine.disable();
    vi.advanceTimersByTime(60_000);
    expect(made.tones).toHaveLength(0);
    vi.useRealTimers();
  });

  it('plays the interface as soft tones made in the browser, through the effects group (HG-3)', () => {
    const { engine, made, fetched } = setup();
    engine.enable();
    engine.play('sfx.ui.open');
    // Two notes, each a sine that swells in fast and dies away, and no file fetched.
    expect(made.tones).toHaveLength(2);
    expect(made.tones.map((tone) => [tone.type, tone.frequency.value])).toEqual([['sine', 440], ['sine', 659]]);
    expect(made.tones[1]?.started[0]).toBeCloseTo(10.07, 9);
    expect(made.tones[0]?.stopped[0]).toBeCloseTo(10.13, 9);
    expect(fetched).toEqual([]);
    const envelope = made.gains.at(-1)?.gain.ramps.map((ramp) => ramp.value);
    expect(envelope).toEqual([0, 0.11, 0.11 * 0.35, 0]);
    engine.disable();
  });

  it('streams the music in a loop, fades one piece into the next, and remembers it while the sound is off (HG-3)', () => {
    vi.useFakeTimers();
    const { engine, made, audios } = setup();
    // Chosen before the sound is on: nothing plays, and it starts when the sound comes on.
    engine.setMusic('music.day');
    expect(audios).toHaveLength(0);
    expect(engine.music).toBeNull();
    engine.enable();
    expect(audios.map((audio) => [audio.url, audio.loop, audio.playing])).toEqual([['/audio/kevin-macleod-music/village-consort.ogg', true, 1]]);
    expect(engine.music).toBe('music.day');
    // It streams through the music group, fading in over three seconds.
    expect(made.streams).toHaveLength(1);
    const fadeIn = made.gains.at(-1);
    expect(made.streams[0]?.to).toEqual([fadeIn]);
    expect(fadeIn?.to).toEqual([made.gains[2]]);
    expect(fadeIn?.gain.ramps).toEqual([{ value: 0, at: 10 }, { value: 1, at: 10 + MUSIC_FADE_SECONDS }]);
    // The same piece again changes nothing.
    engine.setMusic('music.day');
    expect(audios).toHaveLength(1);
    // Night falls: the night piece fades in as the day piece fades out, then stops.
    engine.setMusic('music.night');
    expect(audios.map((audio) => audio.url)).toEqual(['/audio/kevin-macleod-music/village-consort.ogg', '/audio/kevin-macleod-music/teller-of-the-tales.ogg']);
    expect(fadeIn?.gain.ramps.at(-1)).toEqual({ value: 0, at: 10 + MUSIC_FADE_SECONDS });
    expect(audios[0]?.paused).toBe(0);
    vi.advanceTimersByTime(MUSIC_FADE_SECONDS * 1000 + 200);
    expect(audios[0]?.paused).toBe(1);
    expect(engine.music).toBe('music.night');
    // Silence, then the sound off: the music stops with it.
    engine.setMusic(null);
    expect(engine.music).toBeNull();
    engine.setMusic('music.festive');
    engine.disable();
    expect(audios.at(-1)?.paused).toBe(1);
    vi.useRealTimers();
  });
});
