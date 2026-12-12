/**
 * Appraisal: how news becomes emotion (MODELORA.md 7.3). One function per the table of that
 * section, with every coefficient read from `rules/appraisal.json`.
 */
import { EMOTIONS } from '@modelora/contracts';
import type { AppraisalRules, Citizen, Emotion, NewsItem, Rules, VillageState } from '@modelora/contracts';

import { newsValence } from './world.ts';
import { clamp } from './support.ts';

export type Hearing = 'witnessed' | 'heard' | 'lived';
export type Appraisal = { changes: Partial<Record<Emotion, number>>; total: number; indifferent: boolean };

type News = Pick<NewsItem, 'kind' | 'subjectId' | 'houseId' | 'valence' | 'loudness'>;

function add(changes: Partial<Record<Emotion, number>>, emotion: Emotion, amount: number): void {
  if (amount > 0) changes[emotion] = (changes[emotion] ?? 0) + amount;
}

/** `I = scale * L * |v| * hearing`. Living through something counts as witnessing it. */
export function intensity(loudness: number, valence: number, hearing: Hearing, rules: AppraisalRules): number {
  const factor = hearing === 'heard' ? rules.hearing.heard : rules.hearing.witnessed;
  return rules.intensityScale * loudness * Math.abs(valence) * factor;
}

/** `a = clamp((affinity + sameHouseBonus * sameHouse) / 100, -1, 1)`. */
export function regard(observer: Citizen, subject: { id: string; houseId: string }, rules: AppraisalRules): number {
  const affinity = observer.relationships[subject.id]?.affinity ?? 0;
  const sameHouse = observer.houseId === subject.houseId ? 1 : 0;
  return clamp((affinity + rules.sameHouseBonus * sameHouse) / 100, -1, 1);
}

/** A piece of news as one observer takes it in: how strongly, and whether it is good or bad. */
type Taking = {
  observer: Citizen;
  news: News;
  strength: number;
  good: boolean;
  bad: boolean;
  coefficients: AppraisalRules;
  changes: Partial<Record<Emotion, number>>;
};

/** News about oneself: joy and pride when good, sadness and shame when bad. */
function feelForSelf({ observer, strength, good, bad, coefficients, changes }: Taking): void {
  if (good) {
    add(changes, 'joy', coefficients.selfGood.joy * strength);
    add(changes, 'pride', coefficients.selfGood.pride * strength);
  } else if (bad) {
    add(changes, 'sadness', coefficients.selfBad.sadness * strength * (1 + observer.temperament.neuroticism));
    add(changes, 'shame', coefficients.selfBad.shame * strength);
  }
}

/** Good news about someone else: joy as far as they are liked, envy and fear when they are a rival at the same job. */
function feelOthersGoodNews({ observer, strength, coefficients, changes }: Taking, subject: Citizen, liking: number): void {
  const { neuroticism, agreeableness } = observer.temperament;
  const sameJob = observer.job !== null && observer.job === subject.job ? 1 : 0;
  const rival = coefficients.rivalGood;
  add(changes, 'joy', coefficients.likedGood.joy * strength * liking);
  add(
    changes,
    'envy',
    rival.envy *
      strength *
      (rival.envyBase + rival.envySameJob * sameJob) *
      Math.max(rival.rivalry * sameJob - liking, 0) *
      (rival.neuroticismBase + neuroticism) *
      (1 - rival.agreeablenessDamping * agreeableness),
  );
  add(changes, 'fear', rival.fear * strength * sameJob * ((100 - observer.needs.income) / 100));
}

/** News about another citizen: grief at a death of someone liked, and otherwise by how they are liked. */
function feelForOther(taking: Taking, subject: Citizen): void {
  const { observer, news, strength, good, bad, coefficients, changes } = taking;
  const { agreeableness } = observer.temperament;
  const liking = regard(observer, subject, coefficients);
  if (news.kind === 'death') {
    add(changes, 'grief', coefficients.death.grief * Math.max(liking, 0));
    add(changes, 'sadness', coefficients.death.sadness * Math.max(liking, 0));
  } else if (good) {
    feelOthersGoodNews(taking, subject, liking);
  } else if (bad) {
    add(changes, 'sadness', coefficients.likedBad.sadness * strength * liking * (coefficients.likedBad.agreeablenessBase + agreeableness));
    add(changes, 'joy', coefficients.dislikedBad.joy * strength * Math.max(-liking, 0) * (1 - agreeableness));
  }
}

/** News about another house is felt through how the two houses stand with each other. */
function feelForOtherHouse({ observer, news, strength, good, bad, coefficients, changes }: Taking, state: VillageState): void {
  const liking = clamp((state.houses[observer.houseId]?.relations[news.subjectId] ?? 0) / 100, -1, 1);
  if (good) add(changes, 'joy', coefficients.likedGood.joy * strength * liking);
  else if (bad) add(changes, 'joy', coefficients.dislikedBad.joy * strength * Math.max(-liking, 0) * (1 - observer.temperament.agreeableness));
}

/** Whether news touches the observer's own house: about one of its members, about it, or naming it. */
function aboutOwnHouse(observer: Citizen, news: News, subject: Citizen | undefined, state: VillageState): boolean {
  return (subject?.houseId ?? news.houseId ?? (news.subjectId in state.houses ? news.subjectId : null)) === observer.houseId;
}

/**
 * What an observer feels on learning a piece of news. Below the indifference threshold nothing is
 * felt and no memory forms.
 */
export function appraise(observer: Citizen, news: News, hearing: Hearing, state: VillageState, rules: Rules): Appraisal {
  const coefficients = rules.appraisal;
  const valence = newsValence(news, rules);
  const strength = intensity(news.loudness, valence, hearing, coefficients);
  const changes: Partial<Record<Emotion, number>> = {};
  const subject = state.citizens[news.subjectId];
  const taking: Taking = { observer, news, strength, good: valence > 0, bad: valence < 0, coefficients, changes };

  if (subject?.id === observer.id) feelForSelf(taking);
  else if (subject !== undefined) feelForOther(taking, subject);
  else if (news.subjectId in state.houses && news.subjectId !== observer.houseId) feelForOtherHouse(taking, state);
  else if (news.subjectId === observer.houseId && taking.good) {
    add(changes, 'joy', coefficients.likedGood.joy * strength * clamp(coefficients.sameHouseBonus / 100, -1, 1));
  }

  if (taking.bad && aboutOwnHouse(observer, news, subject, state) && subject?.id !== observer.id) add(changes, 'fear', coefficients.houseBad.fear * strength);

  const total = EMOTIONS.reduce((sum, emotion) => sum + (changes[emotion] ?? 0), 0);
  return { changes, total, indifferent: total < coefficients.indifferenceBelow };
}
