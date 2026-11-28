import { describe, expect, it } from 'vitest';
import { z } from 'zod';
import {
  collectAliases,
  toInputJsonSchema,
  toOutputJsonSchema,
  unwrapInput,
} from '../../../src/domain/openapi/schema-input.js';
import { withAliases } from '../../../src/shared/aliases.js';

type Json = Record<string, unknown>;
const props = (json: Json) => json.properties as Record<string, Json>;

const conAlias = z.preprocess(
  withAliases({ name: ['nombre'], startDate: ['fechaInicio', 'inicio'] }),
  z.object({
    name: z.string().min(3),
    startDate: z.iso.date().optional(),
  }),
);

describe('[RNF-13] unwrapInput', () => {
  it('devuelve el objeto que hay dentro de un preprocess', () => {
    const inner = z.object({ a: z.string() });
    expect(unwrapInput(z.preprocess((v) => v, inner))).toBe(inner);
  });

  it('baja por preprocess anidados', () => {
    const inner = z.object({ a: z.string() });
    expect(unwrapInput(z.preprocess((v) => v, z.preprocess((v) => v, inner)))).toBe(inner);
  });

  it('deja igual un esquema sin preprocess', () => {
    const plain = z.object({ a: z.string() });
    expect(unwrapInput(plain)).toBe(plain);
    const piped = z.string().transform((v) => v.length);
    expect(unwrapInput(piped)).toBe(piped);
  });
});

describe('[RNF-13] collectAliases', () => {
  it('reúne los alias de cada preprocess anidado', () => {
    const schema = z.preprocess(
      withAliases({ a: ['x'] }),
      z.preprocess(withAliases({ b: ['y'] }), z.object({ a: z.string(), b: z.string() })),
    );
    expect(collectAliases(schema)).toEqual({ a: ['x'], b: ['y'] });
  });

  it('ignora un preprocess sin mapa y un esquema sin preprocess', () => {
    expect(collectAliases(z.preprocess((v) => v, z.object({})))).toEqual({});
    expect(collectAliases(z.object({}))).toEqual({});
  });
});

describe('[RNF-13] toInputJsonSchema', () => {
  it('con preprocess devuelve las propiedades del objeto y no {}', () => {
    const json = toInputJsonSchema(conAlias);
    expect(json).not.toEqual({});
    expect(json.type).toBe('object');
    expect(Object.keys(props(json))).toEqual(['name', 'startDate']);
    expect(json.required).toEqual(['name']);
    expect(json.$schema).toBeUndefined();
  });

  it('menciona los alias de entrada en la descripción de la propiedad', () => {
    const json = toInputJsonSchema(conAlias);
    expect(props(json).name?.description).toContain('`nombre`');
    expect(props(json).startDate?.description).toContain('`fechaInicio`');
    expect(props(json).startDate?.description).toContain('`inicio`');
  });

  it('conserva la descripción existente y agrega los alias', () => {
    const schema = z.preprocess(
      withAliases({ name: ['nombre'] }),
      z.object({ name: z.string().describe('Nombre del torneo') }),
    );
    expect(props(toInputJsonSchema(schema)).name?.description).toBe(
      'Nombre del torneo También se acepta como: `nombre`.',
    );
  });

  it('un alias de una propiedad inexistente no rompe nada', () => {
    const schema = z.preprocess(withAliases({ otra: ['x'], name: [] }), z.object({ name: z.string() }));
    expect(props(toInputJsonSchema(schema)).name?.description).toBeUndefined();
  });

  it('un objeto sin propiedades con alias no falla', () => {
    const schema = z.preprocess(withAliases({ a: ['x'] }), z.string());
    expect(toInputJsonSchema(schema)).toMatchObject({ type: 'string' });
  });

  it('refine no cambia la forma', () => {
    const json = toInputJsonSchema(z.object({ a: z.string() }).refine((v) => v.a.length > 0));
    expect(Object.keys(props(json))).toEqual(['a']);
  });

  it('transform expone el tipo de entrada', () => {
    const json = toInputJsonSchema(z.object({ lista: z.string().transform((v) => v.split(',')) }));
    expect(props(json).lista?.type).toBe('string');
  });

  it('default, optional y nullable no son obligatorios', () => {
    const json = toInputJsonSchema(
      z.object({
        a: z.string().default('x'),
        b: z.string().optional(),
        c: z.string().nullable(),
        d: z.string(),
      }),
    );
    expect(json.required).toEqual(['c', 'd']);
    expect(props(json).c?.nullable).toBe(true);
  });

  it('coerce y enum se describen', () => {
    const json = toInputJsonSchema(z.object({ page: z.coerce.number(), estado: z.enum(['a', 'b']) }));
    expect(props(json).page).toBeDefined();
    expect(props(json).estado?.enum).toEqual(['a', 'b']);
  });

  it('uuid y fechas conservan su format', () => {
    const json = toInputJsonSchema(
      z.object({ id: z.uuid(), dia: z.iso.date(), momento: z.iso.datetime() }),
    );
    expect(props(json).id?.format).toBe('uuid');
    expect(props(json).dia?.format).toBe('date');
    expect(props(json).momento?.format).toBe('date-time');
  });

  it('un tipo no representable no lanza excepción', () => {
    expect(() => toInputJsonSchema(z.object({ n: z.bigint(), f: z.custom<string>(() => true) }))).not.toThrow();
  });
});

describe('[RNF-13] toOutputJsonSchema', () => {
  it('describe el lado de salida: el valor por omisión sí es obligatorio', () => {
    const json = toOutputJsonSchema(z.object({ a: z.string().default('x'), b: z.string().optional() }));
    expect(json.required).toEqual(['a']);
    expect(json.$schema).toBeUndefined();
  });
});
