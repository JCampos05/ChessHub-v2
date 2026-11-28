import { z, type ZodType } from 'zod';
import type { JsonObject } from './types.js';

type AliasMap = Readonly<Record<string, readonly string[]>>;

interface PipeDef {
  type: string;
  in?: ZodType;
  out?: ZodType;
  transform?: unknown;
}

const defOf = (schema: ZodType): PipeDef => schema._zod.def as unknown as PipeDef;

function preprocessTarget(schema: ZodType): { target: ZodType; fn: unknown } | undefined {
  const def = defOf(schema);
  if (def.type !== 'pipe' || !def.in || !def.out) return undefined;
  const origin = defOf(def.in);
  if (origin.type !== 'transform') return undefined;
  return { target: def.out, fn: origin.transform };
}

export function unwrapInput(schema: ZodType): ZodType {
  let current = schema;
  for (let next = preprocessTarget(current); next; next = preprocessTarget(current)) {
    current = next.target;
  }
  return current;
}

// Reúne los mapas de alias de todos los preprocess anidados (`withAliases` expone `aliases`).
export function collectAliases(schema: ZodType): AliasMap {
  const merged: Record<string, readonly string[]> = {};
  let current = schema;
  for (let next = preprocessTarget(current); next; next = preprocessTarget(current)) {
    const map = (next.fn as { aliases?: AliasMap } | undefined)?.aliases;
    if (map) Object.assign(merged, map);
    current = next.target;
  }
  return merged;
}

function mentionAliases(json: JsonObject, aliases: AliasMap): void {
  const properties = json.properties;
  if (typeof properties !== 'object' || properties === null) return;
  for (const [name, names] of Object.entries(aliases)) {
    const property = (properties as Record<string, unknown>)[name];
    if (typeof property !== 'object' || property === null || names.length === 0) continue;
    const prop = property as JsonObject;
    const mention = `También se acepta como: ${names.map((alias) => `\`${alias}\``).join(', ')}.`;
    prop.description = typeof prop.description === 'string' ? `${prop.description} ${mention}` : mention;
  }
}

function convert(schema: ZodType, io: 'input' | 'output'): JsonObject {
  const json = z.toJSONSchema(unwrapInput(schema), {
    target: 'openapi-3.0',
    io,
    unrepresentable: 'any',
  }) as JsonObject;
  delete json.$schema;
  return json;
}

// JSON Schema de lo que el cliente envía: el lado de entrada del esquema Zod.
export function toInputJsonSchema(schema: ZodType): JsonObject {
  const json = convert(schema, 'input');
  mentionAliases(json, collectAliases(schema));
  return json;
}

// JSON Schema de lo que el servidor responde
export function toOutputJsonSchema(schema: ZodType): JsonObject {
  return convert(schema, 'output');
}
