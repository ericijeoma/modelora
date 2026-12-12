/**
 * Identity (MODELORA.md 6.2): who is who in the model catalog.
 *
 * From a catalog id of the form `maker/slug`: the maker is the house; variant tags, date stamps
 * and noise words are stripped; what remains is split into a family, a version and tier words.
 * House plus family plus tier is the line; the version is the generation.
 *
 * Everything here is pure and total: any string classifies into exactly one category, and nothing
 * throws (P15). The lists it reads are data (`rules/identity.json`).
 */
import { ENTITY_ID_PATTERN } from '@modelora/contracts';
import { compareText, trimEdges } from '@modelora/utilities';
import type { CatalogEntry, Identity, IdentityCategory, IdentityRules, ModelPortrait, RegistryEntity } from '@modelora/contracts';

/** The parts read out of a catalog id. */
export type ParsedId = {
  houseId: string;
  /** Family words and tier words in the order they appear, joined by dashes. */
  lineSlug: string;
  /** The line without its tier and size words: what sibling lines share. */
  family: string;
  generation: string;
};

export type ParseResult = { ok: true; parsed: ParsedId } | { ok: false; reason: string };

const VERSION = /^v?(\d{1,3}(?:\.\d{1,3})*)$/;
const SIZE = /^\d+(?:\.\d+)?[bkm]$/;
const WORD_THEN_REST = /^([a-z]+)(\d[a-z0-9.]*)$/;
const VERSION_THEN_WORD = /^(\d{1,3}(?:\.\d{1,3})*)([a-z]+)$/;
const YEAR = /^(?:19|20)\d{2}$/;
const MAX_ID_CHARS = 120;

/** Lowercase letters, digits and dashes only, with no dash at either end. Empty when nothing is left. */
export function slugify(text: string): string {
  return trimEdges(text.toLowerCase().replace(/[^a-z0-9]+/g, '-'), '-');
}

type Token = { text: string; kind: 'word' | 'version' | 'size' | 'stamp' };

/** Splits a slug into words, versions, sizes and date stamps. */
function tokenize(slug: string): Token[] {
  const tokens = slug.toLowerCase().split(/[-_\s]+/).flatMap(piecesOf).flatMap(tokensOf);
  markDatesBesideYears(tokens);
  markMonthDayRuns(tokens);
  return tokens.filter((token) => token.text.length > 0);
}

/** One dash-separated part of a slug, cleaned, with a word parted from a version or size stuck to it. */
function piecesOf(raw: string): string[] {
  const piece = trimEdges(raw.replace(/[^a-z0-9.]/g, ''), '.');
  if (piece.length === 0) return [];
  const prefixed = WORD_THEN_REST.exec(piece);
  // `v3` is a version; `qwen3.5` is the word `qwen` and the version 3.5; `r7b` is `r` and the size 7b.
  if (prefixed !== null && !VERSION.test(piece)) return [need(prefixed[1]), need(prefixed[2])];
  return [piece];
}

/** A run of 4, 6 or 8 digits: a year, a year and month, or a whole date. */
function isDateStamp(piece: string): boolean {
  return /^\d+$/.test(piece) && (piece.length === 4 || piece.length === 6 || piece.length === 8);
}

/** What one piece is: a date stamp, a size, a version, a version with a word after it, or a word. */
function tokensOf(piece: string): Token[] {
  if (isDateStamp(piece)) return [{ text: piece, kind: 'stamp' }];
  if (SIZE.test(piece)) return [{ text: piece, kind: 'size' }];
  const version = VERSION.exec(piece);
  if (version !== null) return [{ text: need(version[1]), kind: 'version' }];
  const suffixed = VERSION_THEN_WORD.exec(piece);
  if (suffixed !== null) return [{ text: need(suffixed[1]), kind: 'version' }, { text: need(suffixed[2]), kind: 'word' }];
  return [{ text: piece.replace(/[^a-z0-9]/g, ''), kind: 'word' }];
}

/** A two-digit number read as a version, which may yet turn out to be the month or day of a date. */
function isDatePart(token: Token | undefined): token is Token {
  return token?.kind === 'version' && /^\d{2}$/.test(token.text);
}

/**
 * Two-digit numbers beside a year are the month and day of a date (2024-08-06, 08-2024). A version
 * number before a date keeps its meaning: in `gpt-5-2026-01-01` the 5 is the version.
 */
function markDatesBesideYears(tokens: Token[]): void {
  tokens.forEach((token, index) => {
    if (token.kind !== 'stamp' || !YEAR.test(token.text)) return;
    for (const step of [1, -1]) markDatePartsFrom(tokens, index, step);
  });
}

/** Marks as stamps the up to two date parts next to `index`, going in the direction of `step`. */
function markDatePartsFrom(tokens: Token[], index: number, step: number): void {
  for (let distance = 1; distance <= 2; distance += 1) {
    const neighbour = tokens[index + step * distance];
    if (!isDatePart(neighbour)) return;
    neighbour.kind = 'stamp';
  }
}

/** A month and day on their own (02-15): two-digit numbers side by side, one with a leading zero. */
function markMonthDayRuns(tokens: Token[]): void {
  let start = 0;
  while (start < tokens.length) {
    const end = endOfDatePartRun(tokens, start);
    const run = tokens.slice(start, end);
    if (run.length >= 2 && run.some((token) => token.text.startsWith('0'))) for (const token of run) token.kind = 'stamp';
    // The next run starts after this one; a token that began no run is passed by one.
    start = Math.max(start, end - 1) + 1;
  }
}

/** The index just past the run of date parts that begins at `start` (`start` itself when none does). */
function endOfDatePartRun(tokens: readonly Token[], start: number): number {
  let end = start;
  while (isDatePart(tokens[end])) end += 1;
  return end;
}

function need(value: string | undefined): string {
  return value ?? '';
}

/** Reads the house, line and generation out of a catalog id. Says why when it cannot. */
export function parseCatalogId(catalogId: string, rules: IdentityRules): ParseResult {
  const override = rules.overrides[catalogId];
  const [makerPart, ...rest] = catalogId.split('/');
  const houseId = slugify(makerPart ?? '');
  // A variant tag after a colon names the same model served another way.
  const slug = rest.join('/').split(':')[0] ?? '';
  if (rest.length === 0 || houseId.length === 0 || slugify(slug).length === 0) return { ok: false, reason: 'the id is not of the form maker/slug' };

  const noise = new Set(rules.noise);
  const tiers = new Set(rules.tiers);
  const tokens = tokenize(slug).filter((token) => token.kind !== 'stamp' && !(token.kind === 'word' && noise.has(token.text)));

  // Adjacent version numbers are one version (4-0 is 4.0); versions in two places are ambiguous.
  const groups: string[][] = [];
  tokens.forEach((token, index) => {
    if (token.kind !== 'version') return;
    if (tokens[index - 1]?.kind === 'version') groups.at(-1)?.push(token.text);
    else groups.push([token.text]);
  });
  if (override === undefined && groups.length > 1) return { ok: false, reason: 'the id has version numbers in more than one place' };

  const lineWords = tokens.filter((token) => token.kind !== 'version').map((token) => token.text);
  const familyWords = override === undefined ? tokens.filter((token) => token.kind === 'word' && !tiers.has(token.text)).map((token) => token.text) : [slugify(override.family)];
  if (familyWords.join('').length === 0) return { ok: false, reason: 'the id has no family name' };

  const tierWords = tokens.filter((token) => token.kind === 'size' || (token.kind === 'word' && tiers.has(token.text))).map((token) => token.text);
  const lineSlug = slugify((override === undefined ? lineWords : [...familyWords, ...tierWords]).join('-').replaceAll('.', '-'));
  const generation = override?.generation ?? (groups[0]?.join('.') ?? '0');
  const parsed = { houseId, lineSlug, family: familyWords.join('-'), generation };
  const citizenId = citizenIdOf(parsed);
  if (citizenId.length > MAX_ID_CHARS || !ENTITY_ID_PATTERN.test(citizenId)) return { ok: false, reason: 'the id does not give a usable citizen id' };
  return { ok: true, parsed };
}

export function lineIdOf(parsed: Pick<ParsedId, 'houseId' | 'lineSlug'>): string {
  return `${parsed.houseId}.${parsed.lineSlug}`;
}

/** House, line and generation as one id: `anthropic.claude-opus.4-8` (D-017). */
export function citizenIdOf(parsed: Pick<ParsedId, 'houseId' | 'lineSlug' | 'generation'>): string {
  return `${lineIdOf(parsed)}.${parsed.generation.replaceAll('.', '-')}`;
}

/** Compares two generations number by number: 4.20 is newer than 4.8. */
export function compareGenerations(a: string, b: string): number {
  const left = a.split('.').map(Number);
  const right = b.split('.').map(Number);
  for (let index = 0; index < Math.max(left.length, right.length); index += 1) {
    const difference = (left[index] ?? 0) - (right[index] ?? 0);
    if (difference !== 0) return difference < 0 ? -1 : 1;
  }
  return 0;
}

/** The family of a registered line: its slug without tier and size words. */
export function familyOfLine(lineId: string, houseId: string, rules: IdentityRules): string {
  const tiers = new Set(rules.tiers);
  const slug = lineId.startsWith(`${houseId}.`) ? lineId.slice(houseId.length + 1) : lineId;
  return slug
    .split('-')
    .filter((word) => !tiers.has(word) && !SIZE.test(word))
    .join('-');
}

/** What the classifier needs to know of the registry. */
export type RegistryView = {
  houses: ReadonlySet<string>;
  /** Registered model ids. */
  models: ReadonlySet<string>;
  /** Line id to the generations registered for it. */
  generationsOfLine: ReadonlyMap<string, readonly string[]>;
  /** House id to the families registered in it. */
  familiesOfHouse: ReadonlyMap<string, ReadonlySet<string>>;
};

export function viewOf(entities: readonly RegistryEntity[], rules: IdentityRules): RegistryView {
  const houses = new Set<string>();
  const models = new Set<string>();
  const generationsOfLine = new Map<string, string[]>();
  const familiesOfHouse = new Map<string, Set<string>>();
  for (const entity of entities) {
    if (entity.kind === 'house') houses.add(entity.id);
    if (entity.kind !== 'model' || entity.houseId === null || entity.lineId === null || entity.generation === null) continue;
    houses.add(entity.houseId);
    models.add(entity.id);
    generationsOfLine.set(entity.lineId, [...(generationsOfLine.get(entity.lineId) ?? []), entity.generation]);
    const families = familiesOfHouse.get(entity.houseId) ?? new Set<string>();
    families.add(familyOfLine(entity.lineId, entity.houseId, rules));
    familiesOfHouse.set(entity.houseId, families);
  }
  return { houses, models, generationsOfLine, familiesOfHouse };
}

const compiled = new Map<string, RegExp>();

/** The pattern of a rule, compiled once. The rules loader has already checked that it compiles. */
export function patternOf(source: string): RegExp {
  let pattern = compiled.get(source);
  if (pattern === undefined) {
    pattern = new RegExp(source);
    compiled.set(source, pattern);
  }
  return pattern;
}

function matches(patterns: readonly { pattern: string }[], catalogId: string): number {
  return patterns.findIndex((entry) => patternOf(entry.pattern).test(catalogId));
}

/**
 * Classifies one catalog id against what is registered (the table of Section 6.2). Total: every
 * string gets exactly one category.
 */
export function classifyId(catalogId: string, view: RegistryView, rules: IdentityRules): Identity {
  const none = { catalogId: catalogId.slice(0, 200) || '(empty)', houseId: null, lineId: null, generation: null, citizenId: null };
  const ignored = matches(rules.ignore, catalogId);
  if (ignored !== -1) return { ...none, category: 'ignored', reason: rules.ignore[ignored]?.reason ?? null };
  const institution = matches(rules.institutions, catalogId);
  if (institution !== -1) return { ...none, category: 'institution', reason: rules.institutions[institution]?.reason ?? null };

  const result = parseCatalogId(catalogId, rules);
  if (!result.ok) return { ...none, category: 'unclassified', reason: result.reason };
  const { parsed } = result;
  const lineId = lineIdOf(parsed);
  const citizenId = citizenIdOf(parsed);
  const known = { ...none, houseId: parsed.houseId, lineId, generation: parsed.generation, citizenId, reason: null };

  let category: IdentityCategory;
  const generations = view.generationsOfLine.get(lineId);
  if (view.models.has(citizenId)) category = 'same_citizen';
  else if (!view.houses.has(parsed.houseId)) category = 'new_house';
  else if (generations !== undefined) category = generations.every((registered) => compareGenerations(parsed.generation, registered) > 0) ? 'heir' : 'ancestor';
  else category = view.familiesOfHouse.get(parsed.houseId)?.has(parsed.family) === true ? 'sibling' : 'new_line';
  return { ...known, category };
}

/**
 * The model's own name, as its maker writes it in the catalog: "OpenAI: GPT-4o mini" becomes
 * "GPT-4o mini" (the house is shown beside it), and a variant tag in brackets such as "(free)" is
 * dropped, since every variant is the same citizen. Null when the catalog gives no real name, only
 * the id again, and the name is then made from the id.
 */
export function realNameOf(entry: Pick<CatalogEntry, 'id' | 'name'>): string | null {
  const withoutMaker = entry.name.includes(': ') ? entry.name.slice(entry.name.indexOf(': ') + 2) : entry.name;
  const name = withoutTrailingTag(withoutMaker).replace(/\s+/g, ' ').trim();
  // A name that is one word holding a slash is only the catalog id again (`openai/gpt-4o`).
  if (name.length === 0 || name === entry.id || (name.includes('/') && !/\s/.test(name))) return null;
  return name.slice(0, 80);
}

/**
 * The name without a bracketed tag at its end, and the spaces around it: "Llama 3 (free) " becomes
 * "Llama 3". Written without a regular expression, which could backtrack over a long run of
 * spaces in a name from the catalog.
 */
function withoutTrailingTag(name: string): string {
  const trimmed = name.trimEnd();
  if (!trimmed.endsWith(')')) return name;
  const open = trimmed.lastIndexOf('(');
  if (open === -1 || trimmed.slice(open + 1, -1).includes(')')) return name;
  return trimmed.slice(0, open).trimEnd();
}

function titleCase(slug: string): string {
  return slug
    .split('-')
    .filter((word) => word.length > 0)
    .map((word) => (word.length <= 3 && /\d/.test(word) ? word.toUpperCase() : `${word.charAt(0).toUpperCase()}${word.slice(1)}`))
    .join(' ');
}

/**
 * True when a price is at or below the floor, and also when either is not a number (NaN): every
 * comparison with NaN is false, so `<=` alone would let a NaN price through to the log scale.
 */
export function isAtOrBelowFloor(price: number, floor: number): boolean {
  return Number.isNaN(price) || Number.isNaN(floor) || price <= floor;
}

/** 0 (cheapest) to 100 (dearest) from the completion price in US dollars per million tokens, on a log scale. */
export function priceLevelOf(completionPrice: number, rules: IdentityRules['priceLevel']): number {
  if (isAtOrBelowFloor(completionPrice, rules.floorPrice)) return 0;
  const level = (100 * Math.log(completionPrice / rules.floorPrice)) / Math.log(rules.ceilingPrice / rules.floorPrice);
  return Math.round(Math.min(100, Math.max(0, level)));
}

/** The capability keys of a catalog entry, normalised and sorted (5.5). */
export function capabilitiesOf(entry: CatalogEntry, rules: IdentityRules): string[] {
  const key = (prefix: string, value: string): string => `${prefix}:${value.toLowerCase().trim()}`.slice(0, 60);
  const keys = new Set<string>(['base:chat']);
  for (const modality of entry.inputModalities) keys.add(key('in', modality));
  for (const modality of entry.outputModalities) keys.add(key('out', modality));
  for (const parameter of entry.supportedParameters) keys.add(key('param', parameter));
  for (const capability of rules.contextCapabilities) if (entry.contextLength >= capability.minTokens) keys.add(capability.key);
  return [...keys].filter((value) => value.length > 0).sort(compareText);
}

/** The portrait of the model a catalog entry stands for. `parentId` is the newest registered older generation of its line. */
export function portraitOf(entry: CatalogEntry, parsed: ParsedId, view: RegistryView, rules: IdentityRules): ModelPortrait {
  const lineId = lineIdOf(parsed);
  const older = (view.generationsOfLine.get(lineId) ?? []).filter((generation) => compareGenerations(generation, parsed.generation) < 0).sort(compareGenerations);
  const parent = older.at(-1);
  const generation = parsed.generation === '0' ? '' : ` ${parsed.generation}`;
  const name = realNameOf(entry) ?? `${titleCase(parsed.lineSlug)}${generation}`.slice(0, 80);
  return {
    id: citizenIdOf(parsed),
    houseId: parsed.houseId,
    houseName: rules.houseNames[parsed.houseId] ?? titleCase(parsed.houseId),
    lineId,
    generation: parsed.generation,
    displayName: name,
    parentId: parent === undefined ? null : citizenIdOf({ ...parsed, generation: parent }),
    capabilities: capabilitiesOf(entry, rules),
    contextLength: entry.contextLength,
    priceLevel: priceLevelOf(entry.completionPrice, rules.priceLevel),
    createdAt: entry.createdAt,
  };
}

/**
 * Among the catalog ids that stand for one citizen, the one whose entry describes it: the plain
 * id before tagged variants and dated snapshots, then the shortest, then the first by name.
 */
export function canonicalFirst(a: string, b: string): number {
  const rank = (id: string): number => (id.includes(':') ? 2 : 0) + (/\d{4}/.test(id.split('/').slice(1).join('/')) ? 1 : 0);
  return rank(a) - rank(b) || a.length - b.length || compareText(a, b);
}
