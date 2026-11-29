import { describe, expect, it } from 'vitest';
import { toInputJsonSchema } from '../../../src/domain/openapi/schema-input.js';
import type { OperationDef } from '../../../src/domain/openapi/types.js';
import { TAG } from '../../../src/modules/docs/registry/common.js';
import { operations } from '../../../src/modules/docs/registry/index.js';

const label = (op: OperationDef) => `${op.method.toUpperCase()} ${op.path}`;
const find = (method: string, path: string): OperationDef => {
  const op = operations.find((candidate) => candidate.method === method && candidate.path === path);
  if (!op) throw new Error(`Falta la operación ${method.toUpperCase()} ${path} en el registro`);
  return op;
};
const inTag = (tag: string) => operations.filter((op) => op.tag === tag);
const props = (schema: Parameters<typeof toInputJsonSchema>[0]) =>
  (toInputJsonSchema(schema).properties ?? {}) as Record<string, { type?: string; description?: string }>;

describe('[RNF-13] registro completo: jugadores, ratings y categorías', () => {
  it('declara 5 operaciones de jugadores, 2 de ratings y 5 de categorías', () => {
    expect(inTag(TAG.players)).toHaveLength(5);
    expect(inTag(TAG.ratings)).toHaveLength(2);
    expect(inTag(TAG.categories)).toHaveLength(5);
  });

  it('el cuerpo de crear jugador coincide con el esquema Zod', () => {
    const schema = toInputJsonSchema(find('post', '/jugadores').body!);
    expect(Object.keys(schema.properties as object)).toEqual(
      expect.arrayContaining(['fullName', 'birthDate', 'sex', 'federation', 'fideId', 'nationalId', 'clubCode', 'email', 'phone']),
    );
    expect(schema.required).toEqual(['fullName']);
    expect(props(find('post', '/jugadores').body!)['fullName']?.type).toBe('string');
  });

  it('el cuerpo de crear categoría coincide con el esquema Zod', () => {
    const body = find('post', '/categorias').body!;
    const schema = toInputJsonSchema(body);
    expect(Object.keys(schema.properties as object)).toEqual(
      expect.arrayContaining(['name', 'description', 'minAge', 'maxAge', 'defaultCost', 'usesElo']),
    );
    expect(schema.required).toEqual(['name']);
    expect(props(body)['name']?.type).toBe('string');
    expect(props(body)['defaultCost']?.type).toBe('number');
  });

  it('los alias del cuerpo de categoría quedan en la descripción de la propiedad', () => {
    expect(props(find('post', '/categorias').body!)['minAge']?.description).toContain('`edadMinima`');
  });

  it('cada ruta con alias en inglés lo declara completo', () => {
    expect(find('get', '/jugadores/:id').aliases).toEqual(['/players/{id}']);
    expect(find('get', '/jugadores/:id/ratings').aliases).toEqual(['/players/{id}/ratings']);
    expect(find('get', '/categorias').aliases).toEqual(['/categories']);
  });

  it('los permisos documentados coinciden con los del código', () => {
    expect(find('delete', '/jugadores/:id').permission).toBe('player:manage');
    expect(find('post', '/jugadores/:id/ratings').permission).toBe('rating:update');
    expect(find('post', '/categorias').permission).toBe('catalog:manage');
    expect(find('delete', '/categorias/:id').permission).toBe('catalog:manage');
    expect(find('post', '/jugadores').permission).toBeUndefined();
  });
});

describe('[RNF-13] registro completo: torneos y estados', () => {
  it('declara una operación por cada transición de estado', () => {
    for (const name of ['convocatoria', 'inscripciones_cerradas', 'en_juego', 'ronda_en_curso', 'finalizado', 'cancelado']) {
      const op = find('patch', `/torneos/:id/${name}`);
      expect(op.permission, label(op)).toBe('tournament:update');
      expect(op.errors, label(op)).toContain(422);
      expect(op.description, label(op)).toContain('INVALID_STATE_TRANSITION');
      expect(op.tag, label(op)).toBe(TAG.states);
    }
  });

  it('el cuerpo de crear torneo produce propiedades reales y obligatorias', () => {
    const body = find('post', '/torneos').body!;
    const schema = toInputJsonSchema(body);
    expect(Object.keys(schema.properties as object)).toEqual(
      expect.arrayContaining(['name', 'startDate', 'endDate', 'roundsPlanned', 'maxPlayers', 'ratingSystem']),
    );
    expect([...(schema.required as string[])].sort()).toEqual(['endDate', 'name', 'startDate']);
    expect(props(body)['startDate']?.description).toContain('`fechaInicio`');
  });

  it('el cuerpo de actualizar torneo menciona sus alias', () => {
    expect(props(find('patch', '/torneos/:id').body!)['maxPlayers']?.description).toContain('`cupo`');
  });

  it('la consulta del listado produce sus propiedades y menciona los alias', () => {
    const query = find('get', '/torneos').query!;
    expect(Object.keys(props(query))).toEqual(
      expect.arrayContaining(['page', 'limit', 'q', 'estado', 'city', 'categoryId', 'abiertas', 'desde', 'hasta']),
    );
    expect(props(query)['city']?.description).toContain('`ciudad`');
  });

  it('los permisos documentados coinciden con los del código', () => {
    const esperados: Array<[string, string, string | undefined]> = [
      ['post', '/torneos', 'tournament:create'],
      ['patch', '/torneos/:id', 'tournament:update'],
      ['delete', '/torneos/:id', 'tournament:update'],
      ['put', '/torneos/:id/categorias/:categoryId', 'tournament:update'],
      ['delete', '/torneos/:id/categorias/:categoryId', 'tournament:update'],
      ['post', '/torneos/:id/rondas/generar', 'round:manage'],
      ['patch', '/torneos/:id/estado', 'tournament:update'],
      ['get', '/torneos/:id/clasificacion', 'report:read'],
      ['get', '/torneos/:id/desempates', 'report:read'],
      ['get', '/torneos/:id', undefined],
      ['get', '/torneos/:id/historial-estados', undefined],
      ['get', '/torneos/:id/resumen', undefined],
    ];
    for (const [method, path, permission] of esperados) {
      expect(find(method, path).permission, `${method.toUpperCase()} ${path}`).toBe(permission);
    }
  });

  it('las dos rutas auxiliares de reportes llevan la etiqueta de reportes', () => {
    expect(find('get', '/torneos/:id/clasificacion').tag).toBe(TAG.reports);
    expect(find('get', '/torneos/:id/desempates').tag).toBe(TAG.reports);
  });
});

describe('[RNF-13] registro completo: inscripciones, rondas y emparejamientos', () => {
  it('declara el 409 de cupo lleno y de estado incompatible en el alta', () => {
    const op = find('post', '/torneos/:id/inscripciones');
    expect(op.errors).toContain(409);
    expect(op.description).toContain('CAPACITY_FULL');
    expect(op.description).toContain('REGISTRATION_CLOSED');
    expect(op.permission).toBe('registration:manage');
  });

  it('el cuerpo del alta coincide con el esquema Zod y menciona sus alias', () => {
    const body = find('post', '/torneos/:id/inscripciones').body!;
    expect(Object.keys(props(body))).toEqual(['playerId', 'categoryId']);
    expect([...(toInputJsonSchema(body).required as string[])].sort()).toEqual(['categoryId', 'playerId']);
    expect(props(body)['playerId']?.description).toContain('`jugadorId`');
  });

  it('la confirmación de pago exige payment:confirm y declara el alias en inglés', () => {
    const op = find('patch', '/torneos/:id/inscripciones/:registrationId/pago');
    expect(op.permission).toBe('payment:confirm');
    expect(op.aliases).toEqual(['/tournaments/{id}/registrations/{registrationId}/payment']);
  });

  it('rondas y emparejamientos tienen 5 operaciones cada uno', () => {
    expect(inTag(TAG.rounds).filter((op) => op.path.startsWith('/rondas'))).toHaveLength(5);
    expect(inTag(TAG.pairings)).toHaveLength(5);
  });

  it('el emparejamiento declara los conflictos de mesa y de jugador', () => {
    const op = find('post', '/emparejamientos');
    expect(op.description).toContain('BOARD_TAKEN');
    expect(op.description).toContain('PLAYER_ALREADY_PAIRED');
  });
});

describe('[RNF-13] registro completo: partidas, notificaciones, bitácora y eventos', () => {
  it('el PUT y el PATCH del resultado son operaciones distintas con los mismos errores', () => {
    const put = find('put', '/partidas/:id/resultado');
    const patch = find('patch', '/partidas/:id/resultado');
    expect(put).not.toBe(patch);
    for (const op of [put, patch]) {
      expect(op.description, label(op)).toContain('VERSION_CONFLICT');
      expect(op.description, label(op)).toContain('ROUND_NOT_IN_PROGRESS');
      expect(op.errors, label(op)).toContain(409);
      expect(op.permission, label(op)).toBe('game:manage');
      expect(op.aliases, label(op)).toEqual(['/games/{id}/result']);
    }
  });

  it('las partidas pendientes se declaran antes que la consulta por identificador', () => {
    const paths = operations.filter((op) => op.method === 'get' && op.tag === TAG.games).map((op) => op.path);
    expect(paths.indexOf('/partidas/pendientes')).toBeLessThan(paths.indexOf('/partidas/:id'));
  });

  it('la bitácora y los eventos indican su permiso y el ámbito federativo', () => {
    for (const op of [find('get', '/audit-logs'), find('get', '/eventos')]) {
      expect(op.permission, label(op)).toBe('audit:read');
      expect(op.description, label(op)).toContain('OUT_OF_SCOPE');
      expect(op.description, label(op)).toContain('federativo');
    }
  });

  it('las notificaciones fijas y por identificador existen y no exigen permiso', () => {
    for (const [method, path] of [
      ['get', '/notificaciones'],
      ['get', '/notificaciones/unread-count'],
      ['patch', '/notificaciones/leer-todas'],
      ['patch', '/notificaciones/:id/leida'],
    ] as const) {
      expect(find(method, path).permission, `${method} ${path}`).toBeUndefined();
    }
  });
});

describe('[RNF-13] registro completo: reportes', () => {
  it('declara clasificación, analítica, balance y las dos exportaciones', () => {
    const rutas = inTag(TAG.reports)
      .filter((op) => op.path.startsWith('/reportes'))
      .map(label)
      .sort();
    expect(rutas).toEqual([
      'GET /reportes/analitica',
      'GET /reportes/balance',
      'GET /reportes/clasificacion',
      'GET /reportes/exportar/excel',
      'GET /reportes/exportar/pdf',
    ]);
  });

  it('el balance exige report:balance y el resto report:read', () => {
    expect(find('get', '/reportes/balance').permission).toBe('report:balance');
    expect(find('get', '/reportes/analitica').permission).toBe('report:read');
    expect(find('get', '/reportes/clasificacion').permission).toBe('report:read');
  });

  it('las exportaciones declaran contenido binario, 503 y que no se guardan archivos', () => {
    for (const [path, binary] of [
      ['/reportes/exportar/excel', 'xlsx'],
      ['/reportes/exportar/pdf', 'pdf'],
    ] as const) {
      const op = find('get', path);
      expect(op.responses.find((r) => r.status === 200)?.binary, path).toBe(binary);
      expect(op.errors, path).toContain(503);
      expect(op.description, path).toContain('no se guarda');
      expect(op.description, path).toContain('REPORT_TIMEOUT');
      expect(op.description, path).toContain('report:balance');
    }
  });

  it('las consultas producen sus propiedades con los alias de torneo y desempates', () => {
    const query = find('get', '/reportes/exportar/excel').query!;
    expect(Object.keys(props(query))).toEqual(
      expect.arrayContaining(['torneoId', 'categoriaId', 'desde', 'hasta', 'desempates', 'reporte']),
    );
    expect(props(query)['torneoId']?.description).toContain('`tournamentId`');
    expect(props(query)['desempates']?.description).toContain('`tiebreaks`');
    expect(Object.keys(props(find('get', '/reportes/clasificacion').query!))).toEqual(
      expect.arrayContaining(['torneoId', 'page', 'limit']),
    );
  });
});
