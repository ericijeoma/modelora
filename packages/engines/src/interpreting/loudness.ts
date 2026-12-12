/**
 * Loudness (MODELORA.md 6.5): computed, never guessed by the model.
 *
 *   loudness = min(10, log2(1 + distinct_sources) * 2 + log10(1 + total_points) * 1.5)
 */
import { BOUNDS } from '@modelora/contracts';
import type { SignalEvidence } from '@modelora/contracts';
import { compareText } from '@modelora/utilities';

/** The loudness of a signal from how many distinct domains carried it and how many points its stories drew. */
export function loudnessOf(distinctSources: number, totalPoints: number): number {
  const sources = Number.isFinite(distinctSources) ? Math.max(0, distinctSources) : 0;
  const points = Number.isFinite(totalPoints) ? Math.max(0, totalPoints) : 0;
  const raw = Math.log2(1 + sources) * 2 + Math.log10(1 + points) * 1.5;
  return Math.min(BOUNDS.loudness.max, Math.round(raw * 100) / 100);
}

export function loudnessOfEvidence(evidence: SignalEvidence): number {
  return loudnessOf(evidence.domains.length, evidence.points);
}

/** The evidence of two sets of feed items merged into one signal: distinct domains, summed points. */
export function mergeEvidence(a: SignalEvidence, b: SignalEvidence): SignalEvidence {
  return { domains: [...new Set([...a.domains, ...b.domains])].sort(compareText), points: a.points + b.points };
}
