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

function strict(node: Json, path: string): Json {
  if (Array.isArray(node)) return node.map((item, index) => strict(item, `${path}[${String(index)}]`));
  if (node === null || typeof node !== 'object') return node;

  const result: JsonObject = {};
  for (const [key, value] of Object.entries(node)) {
    if (key === 'const') result.enum = [value];
    else if (key === 'properties' && value !== null && typeof value === 'object' && !Array.isArray(value)) {
      result.properties = Object.fromEntries(Object.entries(value).map(([name, child]) => [name, strict(child, `${path}.${name}`)]));
    } else if (key === 'enum' || key === 'required') result[key] = value;
    else if (KEPT.has(key)) result[key] = strict(value, `${path}.${key}`);
  }

  if (result.type === 'object') {
    const properties = Object.keys((result.properties ?? {}) as JsonObject);
    const required = Array.isArray(result.required) ? result.required : [];
    const optional = properties.filter((name) => !required.includes(name));
    if (optional.length > 0) {
      // Strict mode needs every property required; an optional value must be a union with null.
      throw new InvariantError('a model form has an optional property, which strict mode cannot express', { path, optional: optional.join(', ') });
    }
    result.additionalProperties = false;
  }
  return result;
}

/** A form's schema in the strict subset. Throws `InvariantError` for a form that cannot be expressed. */
export function strictJsonSchema(schema: z.ZodType): JsonObject {
  const full = z.toJSONSchema(schema, { unrepresentable: 'any' }) as Json;
  const reduced = strict(full, '$');
  if (reduced === null || typeof reduced !== 'object' || Array.isArray(reduced) || reduced.type !== 'object') {
    throw new InvariantError('a model form must be an object');
  }
  return reduced;
}
