// S4.6: appraisal, one test per row of the table in Section 7.3, with worked numbers.
//
// Throughout: loudness 5 and valence 0.8 or -0.8, witnessed, so I = 10 * 5 * 0.8 * 1.0 = 40.
// The observer has neuroticism 0.4, agreeableness 0.6 and an income need of 60 (deficit 40).
import type { Citizen, Emotion, NewsItem, VillageState } from '@modelora/contracts';
import { rulesWith, sampleCitizen, sampleHash, sampleState, shippedRules } from '@modelora/testkit';
import { describe, expect, it } from 'vitest';

import { appraise, intensity, regard } from './appraisal.ts';
import type { Hearing } from './appraisal.ts';

const rules = shippedRules();
const OBSERVER = 'oakhouse.ember.2';
const SUBJECT = 'riverhall.wren.1';

function world(observer: Partial<Citizen>, subject: Partial<Citizen> = {}): VillageState {
  const state = sampleState();
  state.citizens = {
    [OBSERVER]: sampleCitizen({ temperament: { openness: 0.5, conscientiousness: 0.5, extraversion: 0.5, agreeableness: 0.6, neuroticism: 0.4 }, job: 'builder', ...observer }),
    [SUBJECT]: sampleCitizen({ id: SUBJECT, houseId: 'riverhall', job: 'painter', ...subject }),
  };
  state.houses.riverhall = { ...state.houses.oakhouse!, id: 'riverhall', name: 'Riverhall' };
  return state;
}

function news(overrides: Partial<NewsItem> = {}): NewsItem {
  return { signalId: sampleHash(0x7a), eventId: sampleHash(0x7b), kind: 'praise', subjectId: SUBJECT, houseId: 'riverhall', valence: 0.8, loudness: 5, heard: 5, summary: 'Word went round.', applyAt: '2026-12-22T14', ...overrides };
}

const liking = (affinity: number) => ({ relationships: { [SUBJECT]: { affinity, trust: 50, label: 'acquaintance' as const, met: true } } });

function feel(state: VillageState, item: NewsItem, hearing: Hearing = 'witnessed') {
  const result = appraise(state.citizens[OBSERVER]!, item, hearing, state, rules);
  const rounded = Object.fromEntries(Object.entries(result.changes).map(([emotion, change]) => [emotion, Math.round(change * 1000) / 1000])) as Partial<Record<Emotion, number>>;
  return { changes: rounded, total: Math.round(result.total * 1000) / 1000, indifferent: result.indifferent };
}

describe('intensity and regard', () => {
  it('I = 10 * L * |v| * hearing, with 1.0 for a witness and 0.7 second-hand', () => {
    expect(intensity(5, 0.8, 'witnessed', rules.appraisal)).toBe(40);
    expect(intensity(5, -0.8, 'witnessed', rules.appraisal)).toBe(40);
    expect(intensity(5, 0.8, 'heard', rules.appraisal)).toBeCloseTo(28, 10);
    expect(intensity(5, 0.8, 'lived', rules.appraisal)).toBe(40);
    expect(intensity(0, 1, 'witnessed', rules.appraisal)).toBe(0);
    expect(intensity(10, 1, 'witnessed', rules.appraisal)).toBe(100);
  });

  it('a = clamp((affinity + 40 * sameHouse) / 100, -1, 1)', () => {
    const other = { id: SUBJECT, houseId: 'riverhall' };
    const kin = { id: SUBJECT, houseId: 'oakhouse' };
    expect(regard(sampleCitizen(liking(50)), other, rules.appraisal)).toBe(0.5);
    expect(regard(sampleCitizen(liking(50)), kin, rules.appraisal)).toBeCloseTo(0.9, 12);
    expect(regard(sampleCitizen(liking(80)), kin, rules.appraisal)).toBe(1);
    expect(regard(sampleCitizen(liking(-100)), other, rules.appraisal)).toBe(-1);
    expect(regard(sampleCitizen(), other, rules.appraisal)).toBe(0);
    expect(regard(sampleCitizen(), kin, rules.appraisal)).toBeCloseTo(0.4, 12);
  });
});

describe('appraise (S4.6)', () => {
  it('O is S, good news: joy += 0.6 I and pride += 0.6 I', () => {
    const state = world({});
    expect(feel(state, news({ subjectId: OBSERVER, houseId: 'oakhouse' }))).toEqual({ changes: { joy: 24, pride: 24 }, total: 48, indifferent: false });
  });

  it('O is S, bad news: sadness += 0.6 I (1 + N) and shame += 0.4 I', () => {
    const state = world({});
    // 0.6 * 40 * 1.4 = 33.6 and 0.4 * 40 = 16. Bad news about oneself is not also "bad news about own house".
    expect(feel(state, news({ subjectId: OBSERVER, houseId: 'oakhouse', kind: 'criticism', valence: -0.8 }))).toEqual({ changes: { sadness: 33.6, shame: 16 }, total: 49.6, indifferent: false });
  });

  it('good news about someone liked: joy += 0.4 I a', () => {
    // a = 0.5: 0.4 * 40 * 0.5 = 8. No shared job, so no envy and no fear.
    expect(feel(world(liking(50)), news())).toEqual({ changes: { joy: 8 }, total: 8, indifferent: false });
  });

  it('good news about a same-job rival who is disliked: envy and fear', () => {
    // a = -0.5, k = 1.
    // envy = 0.5 * 40 * (0.3 + 0.7) * max(0.3 + 0.5, 0) * (0.5 + 0.4) * (1 - 0.5 * 0.6) = 20 * 1 * 0.8 * 0.9 * 0.7 = 10.08
    // fear = 0.3 * 40 * 1 * (40 / 100) = 4.8
    const state = world({ ...liking(-50), needs: { energy: 80, income: 60, company: 60, respect: 60, purpose: 70 } }, { job: 'builder' });
    expect(feel(state, news())).toEqual({ changes: { envy: 10.08, fear: 4.8 }, total: 14.88, indifferent: false });
  });

  it('good news about someone disliked in another trade: a little envy, no fear', () => {
    // k = 0: envy = 20 * 0.3 * 0.5 * 0.9 * 0.7 = 1.89, below the indifference threshold of 3.
    expect(feel(world(liking(-50)), news())).toEqual({ changes: { envy: 1.89 }, total: 1.89, indifferent: true });
  });

  it('good news about a liked colleague: joy, and still a trace of envy and fear', () => {
    // a = 0.2, k = 1: joy = 0.4 * 40 * 0.2 = 3.2; envy = 20 * 1 * (0.3 - 0.2) * 0.9 * 0.7 = 1.26; fear = 4.8
    const state = world(liking(20), { job: 'builder' });
    expect(feel(state, news())).toEqual({ changes: { joy: 3.2, envy: 1.26, fear: 4.8 }, total: 9.26, indifferent: false });
    // Liked beyond the rivalry margin, the envy is gone.
    expect(feel(world(liking(30), { job: 'builder' }), news()).changes).toEqual({ joy: 4.8, fear: 4.8 });
  });

  it('feels more envy the more neurotic and the less agreeable the observer', () => {
    const calm = world({ ...liking(-50), temperament: { openness: 0.5, conscientiousness: 0.5, extraversion: 0.5, agreeableness: 1, neuroticism: 0 } }, { job: 'builder' });
    const raw = world({ ...liking(-50), temperament: { openness: 0.5, conscientiousness: 0.5, extraversion: 0.5, agreeableness: 0, neuroticism: 1 } }, { job: 'builder' });
    // 20 * 1 * 0.8 * (0.5 + 0) * (1 - 0.5) = 4 and 20 * 1 * 0.8 * (0.5 + 1) * 1 = 24
    expect(feel(calm, news()).changes.envy).toBe(4);
    expect(feel(raw, news()).changes.envy).toBe(24);
  });

  it('fears a rival more the lower their own income', () => {
    const poor = world({ ...liking(50), needs: { energy: 80, income: 0, company: 60, respect: 60, purpose: 70 } }, { job: 'builder' });
    const rich = world({ ...liking(50), needs: { energy: 80, income: 100, company: 60, respect: 60, purpose: 70 } }, { job: 'builder' });
    expect(feel(poor, news()).changes.fear).toBe(12);
    expect(feel(rich, news()).changes.fear).toBeUndefined();
  });

  it('bad news about someone liked: sadness += 0.4 I a (0.5 + A)', () => {
    // 0.4 * 40 * 0.5 * 1.1 = 8.8
    expect(feel(world(liking(50)), news({ kind: 'criticism', valence: -0.8 }))).toEqual({ changes: { sadness: 8.8 }, total: 8.8, indifferent: false });
  });

  it('bad news about someone disliked: joy += 0.2 I max(-a, 0) (1 - A)', () => {
    // a = -1: 0.2 * 40 * 1 * 0.4 = 3.2
    expect(feel(world(liking(-100)), news({ kind: 'criticism', valence: -0.8 }))).toEqual({ changes: { joy: 3.2 }, total: 3.2, indifferent: false });
  });

  it('bad news about own house: fear += 1.2 I as shipped (0.2 in the table of 7.3, tuned by D-051), about a housemate and about the house itself', () => {
    // A housemate with no relationship is still regarded at a = 0.4: sadness = 0.4 * 40 * 0.4 * 1.1 = 7.04; fear = 1.2 * 40 = 48.
    const housemate = world({}, { houseId: 'oakhouse' });
    expect(feel(housemate, news({ kind: 'criticism', valence: -0.8, houseId: 'oakhouse' }))).toEqual({ changes: { sadness: 7.04, fear: 48 }, total: 55.04, indifferent: false });
    expect(feel(world({}), news({ kind: 'house_bad_news', subjectId: 'oakhouse', houseId: 'oakhouse', valence: -0.8 }))).toEqual({ changes: { fear: 48 }, total: 48, indifferent: false });
    // Bad news about another house frightens nobody here.
    expect(feel(world({}), news({ kind: 'house_bad_news', subjectId: 'riverhall', houseId: 'riverhall', valence: -0.8 })).changes).toEqual({});
  });

  it('good news about own house brings joy, as for someone regarded at the same-house bonus', () => {
    // 0.4 * 40 * 0.4 = 6.4
    expect(feel(world({}), news({ kind: 'house_good_news', subjectId: 'oakhouse', houseId: 'oakhouse' })).changes).toEqual({ joy: 6.4 });
  });

  it('news about another house is felt through how the two houses stand', () => {
    const allied = world({});
    allied.houses.oakhouse = { ...allied.houses.oakhouse!, relations: { riverhall: 50 } };
    expect(feel(allied, news({ kind: 'house_good_news', subjectId: 'riverhall' })).changes).toEqual({ joy: 8 });
    expect(feel(allied, news({ kind: 'house_bad_news', subjectId: 'riverhall', valence: -0.8 })).changes).toEqual({});
    const hostile = world({});
    hostile.houses.oakhouse = { ...hostile.houses.oakhouse!, relations: { riverhall: -100 } };
    expect(feel(hostile, news({ kind: 'house_bad_news', subjectId: 'riverhall', valence: -0.8 })).changes).toEqual({ joy: 3.2 });
    expect(feel(hostile, news({ kind: 'house_good_news', subjectId: 'riverhall' })).changes).toEqual({});
  });

  it('death of S: grief += 100 max(a, 0) and sadness += 30 max(a, 0), whatever the hearing', () => {
    const death = news({ kind: 'death', valence: -1, loudness: 6 });
    expect(feel(world(liking(70)), death)).toEqual({ changes: { grief: 70, sadness: 21 }, total: 91, indifferent: false });
    expect(feel(world(liking(70)), death, 'heard').changes).toEqual({ grief: 70, sadness: 21 });
    // Someone disliked is not grieved for.
    expect(feel(world(liking(-70)), death)).toEqual({ changes: {}, total: 0, indifferent: true });
    // A housemate: a = 0.4 + 0.3, and the loss also frightens the house: fear = 1.2 * (10 * 6 * 1) = 72.
    expect(feel(world(liking(30), { houseId: 'oakhouse' }), death).changes).toEqual({ grief: 70, sadness: 21, fear: 72 });
  });

  it('total change below 3 is indifference', () => {
    // Quiet praise of a mild acquaintance: I = 10 * 1 * 0.8 = 8; joy = 0.4 * 8 * 0.5 = 1.6.
    expect(feel(world(liking(50)), news({ loudness: 1 }))).toEqual({ changes: { joy: 1.6 }, total: 1.6, indifferent: true });
    // Exactly at the threshold is felt: joy = 0.4 * I * 0.5 = 3 when I = 15.
    expect(feel(world(liking(50)), news({ loudness: 1.875 })).indifferent).toBe(false);
    const strict = rulesWith((changed) => (changed.appraisal.indifferenceBelow = 9));
    const state = world(liking(50));
    expect(appraise(state.citizens[OBSERVER]!, news(), 'witnessed', state, strict).indifferent).toBe(true);
  });

  it('is fainter second-hand: hearing 0.7', () => {
    expect(feel(world(liking(50)), news(), 'heard').changes.joy).toBeCloseTo(5.6, 10);
  });

  it('feels nothing about a stranger nobody knows, or about neutral news', () => {
    expect(feel(world({}), news({ subjectId: 'unknown', houseId: null, kind: 'rumor' }))).toEqual({ changes: {}, total: 0, indifferent: true });
    expect(feel(world(liking(50)), news({ valence: 0 }))).toEqual({ changes: {}, total: 0, indifferent: true });
  });

  it('takes the valence of a data signal from the rulebook, not from the item', () => {
    // A feature gained is good news (0.6) whatever the item says: I = 10 * 5 * 0.6 = 30; joy = 0.4 * 30 * 0.5 = 6.
    expect(feel(world(liking(50)), news({ kind: 'feature_gained', valence: -1 })).changes).toEqual({ joy: 6 });
  });
});
