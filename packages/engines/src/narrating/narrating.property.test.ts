// The required property of the Narrating engine (MODELORA.md 11.3): P13, the output filter.
// It runs at least 200 times (tests/setup/fast-check.ts); here many more, since each run is cheap.
import type { SceneBrief } from '@modelora/contracts';
import { FakeModel, sampleHash, shippedRules } from '@modelora/testkit';
import { ManualClock } from '@modelora/utilities';
import fc from 'fast-check';
import { describe, expect, it } from 'vitest';

import { filterLine } from './filter.ts';
import { createNarratingEngine } from './index.ts';

const rules = shippedRules();
const { blockedTerms, realPeople } = rules.safety;

/** Words of a text, split on anything that is not a letter or a digit, in lower case. */
function wordsOf(text: string): string[] {
  return text
    .toLowerCase()
    .split(/[^\p{L}\p{N}]+/u)
    .filter((word) => word.length > 0);
}

/** Whether a text has a term as a run of whole words. Written apart from the filter, to check it. */
function hasTerm(text: string, term: string): boolean {
  const wanted = wordsOf(term);
  const words = wordsOf(text);
  if (wanted.length === 0) return false;
  return words.some((_word, start) => wanted.every((part, offset) => words[start + offset] === part));
}

// Strings likely to trip each rule of the filter, mixed with arbitrary text.
const fragment = fc.oneof(
  fc.string({ unit: 'grapheme', maxLength: 30 }),
  fc.string({ unit: 'binary', maxLength: 30 }),
  fc.constantFrom(...blockedTerms, ...realPeople),
  fc.constantFrom('http://evil.example', 'HTTPS://x.y', 'www.site.org', 'shop.com', '<b>', '>', '<', ' ', '\n', 'the', 'miller', 'said', 'again', 'rapid', 'prompted', 'Altmann', '.', ',', '!'),
  fc.constantFrom(...blockedTerms.map((term) => term.toUpperCase()), ...realPeople.map((name) => name.toLowerCase())),
);
const line = fc.array(fragment, { maxLength: 12 }).map((parts) => parts.join(''));
const spaced = fc.array(fragment, { maxLength: 12 }).map((parts) => parts.join(' '));

describe('required property of the Narrating engine (11.3)', () => {
  it('P13 output filter: for arbitrary strings, an accepted narration line has no URL, no angle bracket, no blocked term, and at most 160 characters', () => {
    let accepted = 0;
    let rejected = 0;
    fc.assert(
      fc.property(fc.oneof(line, spaced, fc.string({ unit: 'binary', maxLength: 400 })), (raw) => {
        const verdict = filterLine(raw, rules.safety);
        if (!verdict.ok) {
          rejected += 1;
          expect(verdict.reason.length).toBeGreaterThan(0);
          return;
        }
        accepted += 1;
        const { text } = verdict;
        expect(text.length).toBeGreaterThan(0);
        expect(text.length).toBeLessThanOrEqual(160);
        expect(text).not.toMatch(/[<>]/);
        expect(text.toLowerCase()).not.toContain('http://');
        expect(text.toLowerCase()).not.toContain('https://');
        expect(text.toLowerCase()).not.toContain('www.');
        for (const term of blockedTerms) expect(hasTerm(text, term), `"${term}" in "${text}"`).toBe(false);
        for (const name of realPeople) expect(hasTerm(text, name), `"${name}" in "${text}"`).toBe(false);
        // What is accepted is accepted again unchanged.
        expect(filterLine(text, rules.safety)).toEqual({ ok: true, text });
      }),
      { numRuns: 3000 },
    );
    // The generator exercises both outcomes.
    expect(accepted).toBeGreaterThan(100);
    expect(rejected).toBeGreaterThan(100);
  });

  it('P13 holds end to end: whatever the model writes, every line that reaches a scene passes the filter', async () => {
    const speakers = ['oakhouse.ember.2', 'oakhouse.flint.1'];
    const brief: SceneBrief = {
      sceneKey: sampleHash(0x81),
      place: 'the square',
      verb: 'talk',
      speakers: speakers.map((id, index) => ({ id, name: index === 0 ? 'Ember 2' : 'Flint 1', house: 'Oakhouse', job: 'builder', emotion: null, emotionStrength: 0, relationship: 'kin', memory: null })),
      cause: 'Ember 2 and Flint 1 met at the square.',
      hour: 14,
      weather: 'clear',
      outdoors: true,
    };
    const written = fc.array(fc.record({ speakerId: fc.constantFrom(...speakers, 'oakhouse.intruder.1'), text: fc.oneof(line, spaced) }), { maxLength: 6 });
    await fc.assert(
      fc.asyncProperty(written, async (lines) => {
        const model = new FakeModel({ clock: new ManualClock('2026-12-22T14:07:00.000Z'), reply: () => ({ scenes: [{ sceneKey: brief.sceneKey, lines }] }) });
        const narration = await createNarratingEngine({ model }).narrateScenes({ hourId: '2026-12-22T14', briefs: [brief], rules, seed: 'seed', useModel: true });
        const [scene] = narration.scenes;
        expect(scene?.lines.length).toBeGreaterThanOrEqual(2);
        expect(scene?.lines.length).toBeLessThanOrEqual(4);
        for (const said of scene?.lines ?? []) {
          expect(speakers).toContain(said.speakerId);
          expect(filterLine(said.text, rules.safety)).toEqual({ ok: true, text: said.text });
        }
      }),
    );
  });
});
