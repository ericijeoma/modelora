/**
 * Interfaces of the three engines (MODELORA.md 4.1). An engine encapsulates how an activity is
 * performed. Engines never import each other (R3).
 */
import type { NewEvent, NewEventOf } from '../events.ts';
import type { EpisodeReply, SceneBrief } from '../forms.ts';
import type { DateId, HourId } from '../primitives.ts';
import type { PublishedMap, PublishedPlaceGeometry } from '../published/index.ts';
import type { Identity, RegistryHold } from '../registry.ts';
import type { Rules } from '../rules.ts';
import type { CatalogEntry, FeedItem, ModelPortrait, Signal } from '../signal.ts';
import type { Place, Storyline, VillageState } from '../state.ts';
import type { Degradation } from './resource-access.ts';

// ---- Interpreting ---------------------------------------------------------------------------

export type CatalogInterpretation = {
  /** Data signals for the confirmed differences. Empty when the diff was quarantined. */
  signals: Signal[];
  /** Catalog ids the identity rules could not parse (6.2). */
  unclassified: { catalogId: string; reason: string }[];
  /** The hold written when a quarantine threshold was breached (6.3). */
  hold: RegistryHold | null;
};

export type HeadlineInterpretation = {
  signals: Signal[];
  accepted: number;
  /** Items rejected by validation, each with its reason. They never stop the tick (8.2). */
  rejected: { key: string; reason: string }[];
  degradations: Degradation[];
  /** False when the model chain was exhausted and text feeds were skipped for this tick (3.3). */
  usedModel: boolean;
};

export type CastCandidate = { portrait: ModelPortrait; stories: number };

export interface InterpretingEngine {
  /** Classifies one catalog entry against the registry. Total: never throws for any id (P15). */
  classify(entry: CatalogEntry, rules: Rules): Promise<Identity>;
  /**
   * Compares the newest catalog observation with the registry and emits data signals for the
   * differences that have persisted long enough (6.3, 6.4). Needs no model.
   */
  interpretCatalog(input: { hourId: HourId; entries: CatalogEntry[]; rules: Rules }): Promise<CatalogInterpretation>;
  /**
   * Reads headlines into text signals with the model, in one batch of at most 20 (8.2), and merges
   * them with recent signals about the same subject and kind (6.5).
   */
  interpretHeadlines(input: {
    hourId: HourId;
    items: FeedItem[];
    recentSignals: Signal[];
    rules: Rules;
  }): Promise<HeadlineInterpretation>;
  /** Chooses the founding cast from story counts (6.2). */
  chooseFoundingCast(input: { candidates: CastCandidate[]; rules: Rules }): ModelPortrait[];
  /** The portraits of the models the registry knows and that are still listed, in id order. */
  registeredModels(): Promise<ModelPortrait[]>;
  /**
   * Releases a quarantined diff (6.3): the next look at the catalog is applied whatever its size.
   * Throws `InvariantError` when there is no open hold with this id.
   */
  releaseHold(input: { holdId: string; hourId: HourId }): Promise<RegistryHold>;
  /** The holds waiting for the owner. */
  openHolds(): Promise<RegistryHold[]>;
}

// ---- Simulating -----------------------------------------------------------------------------

/** A signal due in this tick, with the id of its `signal.received` event for causation links. */
export type DueSignal = { signal: Signal; eventId: string };

export type SimulationResult = {
  /** Everything that happened this hour, in order. */
  events: NewEvent[];
  /** The state after the hour. Always equal to folding `events` over the start state (P2). */
  state: VillageState;
  /** Scene candidates, highest score first, each with everything the narrator may be told (7.8). */
  scenes: { brief: SceneBrief; score: number; loudness: number; placeId: string; atMinute: number; participantIds: string[]; causes: string[] }[];
};

/**
 * The Simulating engine is pure (R4): no input or output, no clock, no unseeded randomness.
 * The same inputs always give byte-identical output (P1).
 */
export interface SimulatingEngine {
  simulateHour(state: VillageState, signals: DueSignal[], rules: Rules, hourId: HourId, seed: string): SimulationResult;
  /** The fold: applies one event to a state. Exhaustive over the 43 event types. */
  applyEvent(state: VillageState, event: NewEvent): VillageState;
  fold(state: VillageState, events: readonly NewEvent[]): VillageState;
  /** Builds the genesis state for a founding cast. */
  foundVillage(input: { cast: ModelPortrait[]; rules: Rules; foundingHour: HourId; seed: string }): VillageState;
  /** The long sleep (7.9): the event that covers a gap, ready to be written as the resuming tick's first event. */
  skipTime(state: VillageState, rules: Rules, toHour: HourId): NewEventOf<'world.time_skipped'>;
  /** A deterministic hash of a state, for checkpoints and replay verification. */
  hashState(state: VillageState): string;
  /** The map as the viewer is told it (5.4): the ground, the fixed places and the main street. */
  describeMap(rules: Rules): PublishedMap;
  /** Where a place stands and its spots. Needed for buildings on plots, which are not part of the fixed map. */
  describePlace(rules: Rules, place: Place): PublishedPlaceGeometry;
}

// ---- Narrating ------------------------------------------------------------------------------

export type NarratedScene = {
  sceneKey: string;
  lines: { speakerId: string; text: string }[];
  source: 'model' | 'template';
  modelId: string | null;
};

export type Narration = {
  /** One entry per scene sent, in the same order. A scene always gets lines (8.4). */
  scenes: NarratedScene[];
  degradations: Degradation[];
};

export type EpisodeInput = {
  date: DateId;
  day: number;
  /** The day's notable events as rule-written sentences. */
  happenings: string[];
  /** The open storyline with the highest tension, for the cliffhanger (5.9). */
  storyline: Storyline | null;
  /** Names of the storyline's subjects, for template text. */
  storylineNames: string[];
  rules: Rules;
  seed: string;
};

export type EpisodeText = EpisodeReply & { source: 'model' | 'template'; modelId: string | null; degradations: Degradation[] };

export interface NarratingEngine {
  /** Writes lines for scenes already decided. Falls back to templates line by line (8.4). */
  narrateScenes(input: { hourId: HourId; briefs: SceneBrief[]; rules: Rules; seed: string; useModel: boolean }): Promise<Narration>;
  /** Writes the title, summary, and cliffhanger of a closed day, with a template fallback (5.9). */
  closeEpisode(input: EpisodeInput & { useModel: boolean }): Promise<EpisodeText>;
}
