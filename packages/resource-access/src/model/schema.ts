/**
 * The JSON schema sent to the provider for a form (MODELORA.md 8.3, DECISIONS.md V-3.3).
 *
 * The provider's strict mode documents only a subset of JSON Schema: types, `enum`, `required`,
 * `additionalProperties: false`, and unions with `null`. Length, range and pattern limits are
 * therefore removed here and enforced by local validation of the reply, which 8.3 requires anyway.
 */
import { InvariantError } from '@modelora/utilities';
import { z } from 'zod';

type Json = null | boolean | number | string | Json[] | JsonObject;
interface JsonObject {
  [key: string]: Json;
}

/** The keywords the provider documents for strict mode. Everything else is dropped. */
const KEPT = new Set(['type', 'enum', 'properties', 'required', 'additionalProperties', 'items', 'anyOf', 'description']);

function isJsonObject(value: Json): value is JsonObject {
  return value !== null && typeof value === 'object' && !Array.isArray(value);
}

/** One keyword of a schema node in the strict subset, under the key it is written as; `undefined` when it is dropped. */
function strictEntry(key: string, value: Json, path: string): [string, Json] | undefined {
  if (key === 'const') return ['enum', [value]];
  if (key === 'properties' && isJsonObject(value)) {
    return [key, Object.fromEntries(Object.entries(value).map(([name, child]) => [name, strict(child, `${path}.${name}`)]))];
  }
  if (key === 'enum' || key === 'required') return [key, value];
  if (KEPT.has(key)) return [key, strict(value, `${path}.${key}`)];
  return undefined;
}

/** Strict mode needs every property of an object required, and no other property allowed. */
function closeObject(node: JsonObject, path: string): void {
  const properties = Object.keys((node.properties ?? {}) as JsonObject);
  const required = Array.isArray(node.required) ? node.required : [];
  const optional = properties.filter((name) => !required.includes(name));
  if (optional.length > 0) {
    // An optional value must be a union with null instead.
    throw new InvariantError('a model form has an optional property, which strict mode cannot express', { path, optional: optional.join(', ') });
  }
  node.additionalProperties = false;
}

/** An object node in the strict subset: its kept keywords, and closed if it is an object schema. */
function strictObject(node: JsonObject, path: string): JsonObject {
  const result: JsonObject = {};
  for (const [key, value] of Object.entries(node)) {
    const entry = strictEntry(key, value, path);
    if (entry !== undefined) result[entry[0]] = entry[1];
  }
  if (result.type === 'object') closeObject(result, path);
  return result;
}

/** Any schema node in the strict subset: arrays and objects are rebuilt, a plain value is kept. */
function strict(node: Json, path: string): Json {
  let rebuilt: Json = node;
  if (Array.isArray(node)) rebuilt = node.map((item, index) => strict(item, `${path}[${String(index)}]`));
  else if (isJsonObject(node)) rebuilt = strictObject(node, path);
  return rebuilt;
}

/** A form's schema in the strict subset. Throws `InvariantError` for a form that cannot be expressed. */
export function strictJsonSchema(schema: z.ZodType): JsonObject {
  const full = z.toJSONSchema(schema, { unrepresentable: 'any' }) as Json;
  const reduced = isJsonObject(full) ? strictObject(full, '$') : null;
  if (reduced?.type !== 'object') throw new InvariantError('a model form must be an object');
  return reduced;
}
