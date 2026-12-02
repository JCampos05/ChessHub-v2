import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { Permission } from '../../src/domain/permissions/catalog.js';
import type { OperationDef } from '../../src/domain/openapi/types.js';
import { operations } from '../../src/modules/docs/registry/index.js';
import { grantScopedRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import {
  actorHas,
  as,
  createActors,
  createScenario,
  snapshot,
  type Actor,
  type ActorKey,
  type Scenario,
} from '../helpers/security.js';
import { CLASSIFICATION, type RouteClass } from './route-classification.js';

// Matriz BOLA/IDOR: el acceso a un recurso se decide por permiso y ámbito, nunca solo por conocer su id.

const app = createApp();
const label = (op: OperationDef) => `${op.method.toUpperCase()} ${op.path}`;
const protegidas = operations.filter((op) => !op.public);

type Method = 'get' | 'post' | 'put' | 'patch' | 'delete';
type Decision = 'unauthenticated' | 'forbidden' | 'out-of-scope' | 'allowed';

// Qué debe responder el servidor a un actor que pide una operación sobre el torneo `target`
function decide(actor: Actor, permission: Permission, target: 'A' | 'B'): Decision {
  if (actor.key === 'anonymous') return 'unauthenticated';
  if (!actorHas(actor, permission)) return 'forbidden';
  if (actor.scope === 'FEDERATION') return 'allowed';
  if (actor.scope === (target === 'A' ? 'TOURNAMENT_A' : 'TOURNAMENT_B')) return 'allowed';
  return 'out-of-scope';
}

const methodOf = (key: string): Method => key.split(' ')[0]!.toLowerCase() as Method;

// Ruta real de la operación con los ids del escenario. `primaryId` sustituye al `:id` principal
function urlFor(key: string, s: Scenario, primaryId?: string): string {
  const path = key.split(' ')[1]!;
  const root = path.split('/')[1]!;
  const primaries: Record<string, string> = {
    torneos: s.tournamentId,
    rondas: s.roundId,
    emparejamientos: s.pairingIds[0]!,
    partidas: s.gameIds[0]!,
  };
  return (
    '/api/v1' +
    path
      .replace(':id', primaryId ?? primaries[root]!)
      .replace(':registrationId', s.registrationIds[0]!)
      .replace(':categoryId', s.categoryId)
  );
}

function send(actor: Actor, key: string, url: string, body: object = {}) {
  const method = methodOf(key);
  const req = as(actor, request(app)[method](url));
  return method === 'get' || method === 'delete' ? req : req.send(body);
}

// Resultado esperado de una decisión de autorización, igual para todas las clases
function expectDecision(res: { status: number; body: { code?: string } }, decision: Decision, who: string): void {
  if (decision === 'unauthenticated') {
    expect(res.status, who).toBe(401);
    expect(res.body.code, who).toBe('TOKEN_MISSING');
  } else {
    expect(res.status, who).toBe(403);
    expect(res.body.code, who).toBe(decision === 'forbidden' ? 'FORBIDDEN' : 'OUT_OF_SCOPE');
  }
}

const tournamentOps = Object.entries(CLASSIFICATION).filter(
  (entry): entry is [string, RouteClass & { permission: Permission }] =>
    entry[1].kind === 'tournament' && entry[1].permission !== undefined,
);

describe('[RNF11-plan][R-SEG-01] guarda de la clasificación de rutas', () => {
  it('toda operación protegida del registro está clasificada', () => {
    const sinClasificar = protegidas.map(label).filter((clave) => !(clave in CLASSIFICATION));
    expect(sinClasificar).toEqual([]);
  });

  it('toda clasificación corresponde a una operación protegida del registro', () => {
    const existentes = new Set(protegidas.map(label));
    const sobrantes = Object.keys(CLASSIFICATION).filter((clave) => !existentes.has(clave));
    expect(sobrantes).toEqual([]);
  });

  it('el permiso de la clasificación coincide con el que declara el registro', () => {
    const discrepancias = protegidas
      .filter((op) => CLASSIFICATION[label(op)]?.permission !== op.permission)
      .map((op) => `${label(op)}: clasificación=${CLASSIFICATION[label(op)]?.permission ?? '-'} registro=${op.permission ?? '-'}`);
    expect(discrepancias).toEqual([]);
  });

  it('toda operación con permiso por torneo o en el cuerpo declara un permiso', () => {
    const sinPermiso = Object.entries(CLASSIFICATION)
      .filter(([, clase]) => ['tournament', 'tournament-body', 'global-permission', 'federation', 'report'].includes(clase.kind))
      .filter(([, clase]) => clase.permission === undefined)
      .map(([clave]) => clave);
    expect(sinPermiso).toEqual([]);
  });

  it('una operación nueva sin clasificar haría fallar la guarda', () => {
    const nueva = 'POST /torneos/:id/ejemplo-nuevo';
    const clasificadas = new Set(Object.keys(CLASSIFICATION));
    expect(clasificadas.has(nueva)).toBe(false);
    const simulada = [...protegidas.map(label), nueva].filter((clave) => !clasificadas.has(clave));
    expect(simulada).toEqual([nueva]);
  });
});

describe('[RNF11-plan][R-SEG-01][RF-ROL-04][RF-ROL-05] clase tournament', () => {
  let a: Scenario;
  let b: Scenario;
  let actors: Record<ActorKey, Actor>;

  beforeAll(async () => {
    await resetDb();
    a = await createScenario();
    b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('la clase tournament cubre al menos veinte operaciones', () => {
    expect(tournamentOps.length).toBeGreaterThanOrEqual(20);
  });

  it.each(tournamentOps)('%s: todo actor no permitido se rechaza y la base no cambia', async (key, clase) => {
    const antesA = await snapshot(a.tournamentId);
    const antesB = await snapshot(b.tournamentId);

    for (const actor of Object.values(actors)) {
      const decision = decide(actor, clase.permission, 'A');
      if (decision === 'allowed') continue;
      const res = await send(actor, key, urlFor(key, a));
      if (decision === 'unauthenticated') {
        expect(res.status, `${actor.key}`).toBe(401);
        expect(res.body.code, `${actor.key}`).toBe('TOKEN_MISSING');
      } else {
        expect(res.status, `${actor.key}`).toBe(403);
        expect(res.body.code, `${actor.key}`).toBe(decision === 'forbidden' ? 'FORBIDDEN' : 'OUT_OF_SCOPE');
      }
    }

    expect(await snapshot(a.tournamentId)).toEqual(antesA);
    expect(await snapshot(b.tournamentId)).toEqual(antesB);
  });

  it.each(tournamentOps)('%s: el organizador del torneo A no alcanza el torneo B', async (key, clase) => {
    const antesB = await snapshot(b.tournamentId);
    const actor = actors.ownOrganizer;
    const decision = decide(actor, clase.permission, 'B');
    expect(decision).not.toBe('allowed');

    const res = await send(actor, key, urlFor(key, b));
    expect(res.status).toBe(403);
    expect(res.body.code).toBe(decision === 'forbidden' ? 'FORBIDDEN' : 'OUT_OF_SCOPE');
    expect(await snapshot(b.tournamentId)).toEqual(antesB);
  });

  it.each(tournamentOps)('%s: quien tiene el permiso y el ámbito no recibe 401 ni 403', async (key, clase) => {
    // Escenario propio: la operación puede modificarlo o darlo de baja
    const fresco = await createScenario();
    await grantScopedRole(actors.ownOrganizer.userId!, 'ORGANIZER', 'TOURNAMENT', fresco.tournamentId);

    for (const actor of [actors.SUPER_ADMIN, actors.ownOrganizer]) {
      // Sin el permiso en ningún ámbito la operación no aplica a este actor (lo cubre la prueba de rechazo)
      if (!actorHas(actor, clase.permission)) continue;
      const res = await send(actor, key, urlFor(key, fresco));
      expect([401, 403], `${actor.key} ${res.status}`).not.toContain(res.status);
      expect(res.status, `${actor.key}`).toBeLessThan(500);
    }
  });

  it.each(tournamentOps.filter(([key]) => key.includes(':id')))(
    '%s: un id mal formado o inexistente responde 404 a quien tiene el permiso',
    async (key) => {
      for (const id of ['no-es-un-uuid', "1' OR '1'='1", randomUUID()]) {
        const res = await send(actors.SUPER_ADMIN, key, urlFor(key, a, encodeURIComponent(id)));
        expect(res.status, id).toBe(404);
      }
    },
  );
});

// H-06: sin permiso no debe poder distinguirse un recurso inexistente de uno existente (R-SEG-01: 403 antes que 404)
describe('[RNF11-plan][R-SEG-01] orden de las verificaciones (H-06)', () => {
  let a: Scenario;
  let actors: Record<ActorKey, Actor>;

  beforeAll(async () => {
    await resetDb();
    a = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each(tournamentOps.filter(([key]) => key.includes(':id')))(
    '%s: sin permiso, un id inexistente responde igual que uno existente (403 FORBIDDEN)',
    async (key) => {
      const existente = await send(actors.noRole, key, urlFor(key, a));
      const inexistente = await send(actors.noRole, key, urlFor(key, a, randomUUID()));
      expect(existente.status).toBe(403);
      expect(inexistente.status).toBe(existente.status);
      expect(inexistente.body.code).toBe(existente.body.code);
    },
  );
});

// El torneo viaja en el cuerpo: el permiso y el ámbito se comprueban con ese torneo, no con el que el actor administra
const bodyOps = Object.entries(CLASSIFICATION).filter(
  (entry): entry is [string, RouteClass & { permission: Permission }] =>
    entry[1].kind === 'tournament-body' && entry[1].permission !== undefined,
);

function bodyFor(key: string, s: Scenario): object {
  if (key === 'POST /rondas') return { tournamentId: s.tournamentId, number: 5 };
  if (key === 'POST /emparejamientos') {
    return {
      tournamentId: s.tournamentId,
      roundNumber: 1,
      board: 9,
      whitePlayerId: s.playerIds[0],
      blackPlayerId: s.playerIds[1],
    };
  }
  return { tournamentId: s.tournamentId, roundNumber: 1, whitePlayerId: s.playerIds[0], blackPlayerId: s.playerIds[1] };
}

describe('[RNF11-plan][R-SEG-01][RF-ROL-04] clase tournament-body', () => {
  let a: Scenario;
  let b: Scenario;
  let actors: Record<ActorKey, Actor>;

  beforeAll(async () => {
    await resetDb();
    a = await createScenario();
    b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('la clase cubre rondas, emparejamientos y partidas', () => {
    expect(bodyOps.map(([key]) => key).sort()).toEqual(['POST /emparejamientos', 'POST /partidas', 'POST /rondas']);
  });

  it.each(bodyOps)('%s: con el torneo A en el cuerpo, todo actor no permitido se rechaza y la base no cambia', async (key, clase) => {
    const antesA = await snapshot(a.tournamentId);
    const antesB = await snapshot(b.tournamentId);

    for (const actor of Object.values(actors)) {
      const decision = decide(actor, clase.permission, 'A');
      if (decision === 'allowed') continue;
      const res = await send(actor, key, urlFor(key, a), bodyFor(key, a));
      expectDecision(res, decision, actor.key);
    }

    expect(await snapshot(a.tournamentId)).toEqual(antesA);
    expect(await snapshot(b.tournamentId)).toEqual(antesB);
  });

  it.each(bodyOps)('%s: el organizador del torneo A no crea nada en el torneo B', async (key, clase) => {
    const antesB = await snapshot(b.tournamentId);
    const decision = decide(actors.ownOrganizer, clase.permission, 'B');
    const res = await send(actors.ownOrganizer, key, urlFor(key, b), bodyFor(key, b));
    expectDecision(res, decision, 'ownOrganizer');
    expect(await snapshot(b.tournamentId)).toEqual(antesB);
  });

  it.each(bodyOps)('%s: quien tiene el permiso y el ámbito no recibe 401 ni 403', async (key, clase) => {
    const fresco = await createScenario();
    await grantScopedRole(actors.ownOrganizer.userId!, 'ORGANIZER', 'TOURNAMENT', fresco.tournamentId);
    for (const actor of [actors.SUPER_ADMIN, actors.ownOrganizer]) {
      if (!actorHas(actor, clase.permission)) continue;
      const res = await send(actor, key, urlFor(key, fresco), bodyFor(key, fresco));
      expect([401, 403], `${actor.key} ${res.status}`).not.toContain(res.status);
      expect(res.status, actor.key).toBeLessThan(500);
    }
  });

  it.each(bodyOps)('%s: un torneo inexistente en el cuerpo no se confunde con uno ajeno', async (key) => {
    const res = await send(actors.SUPER_ADMIN, key, urlFor(key, a), { ...bodyFor(key, a), tournamentId: randomUUID() });
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('REFERENCE_NOT_FOUND');
  });
});

// Reportes: el torneo viene en la ruta o en `torneoId`; sin él, el resultado se acota al ámbito del usuario
const reportOps = Object.entries(CLASSIFICATION).filter(
  (entry): entry is [string, RouteClass & { permission: Permission }] =>
    entry[1].kind === 'report' && entry[1].permission !== undefined,
);

function reportUrl(key: string, s: Scenario): string {
  const path = key.split(' ')[1]!;
  if (path.startsWith('/torneos/')) return urlFor(key, s);
  return `/api/v1${path}?torneoId=${s.tournamentId}`;
}

describe('[RNF11-plan][R-SEG-01][RF-ROL-04] clase report', () => {
  let a: Scenario;
  let b: Scenario;
  let actors: Record<ActorKey, Actor>;

  beforeAll(async () => {
    await resetDb();
    a = await createScenario();
    b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('la clase cubre siete reportes', () => {
    expect(reportOps).toHaveLength(7);
  });

  it.each(reportOps)('%s: con el torneo A, todo actor no permitido se rechaza', async (key, clase) => {
    for (const actor of Object.values(actors)) {
      const decision = decide(actor, clase.permission, 'A');
      if (decision === 'allowed') continue;
      const res = await send(actor, key, reportUrl(key, a));
      expectDecision(res, decision, actor.key);
    }
  });

  it.each(reportOps)('%s: el organizador del torneo A no ve el torneo B', async (key, clase) => {
    const res = await send(actors.ownOrganizer, key, reportUrl(key, b));
    expectDecision(res, decide(actors.ownOrganizer, clase.permission, 'B'), 'ownOrganizer');
  });

  it.each(reportOps)('%s: quien tiene el permiso y el ámbito no recibe 401 ni 403', async (key, clase) => {
    for (const actor of [actors.SUPER_ADMIN, actors.ownOrganizer]) {
      if (!actorHas(actor, clase.permission)) continue;
      const res = await send(actor, key, reportUrl(key, a));
      expect([401, 403], `${actor.key} ${res.status}`).not.toContain(res.status);
      expect(res.status, actor.key).toBeLessThan(500);
    }
  });

  it.each(['/reportes/clasificacion', '/reportes/analitica', '/reportes/balance'])(
    'GET %s sin torneoId: el organizador del torneo B no recibe datos del torneo A',
    async (path) => {
      const res = await as(actors.foreignOrganizer, request(app).get(`/api/v1${path}`));
      expect(res.status).toBe(200);
      expect(JSON.stringify(res.body)).not.toContain(a.tournamentId);
    },
  );
});
