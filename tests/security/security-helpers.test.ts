import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { ROLE_PERMISSIONS } from '../../src/domain/permissions/catalog.js';
import { prisma, resetDb } from '../helpers/db.js';
import {
  ROLE_CODES,
  as,
  createActors,
  createScenario,
  forgeTokens,
  snapshot,
  type Actor,
  type ActorKey,
  type Scenario,
} from '../helpers/security.js';

// Humo de los ayudantes de la auditoría: si fallan, ninguna prueba de seguridad significa nada.

const app = createApp();

describe('[RNF11-plan] ayudantes de la auditoría de seguridad', () => {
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

  it('la lista de roles de los ayudantes coincide con el catálogo de permisos', () => {
    expect([...ROLE_CODES].sort()).toEqual(Object.keys(ROLE_PERMISSIONS).sort());
  });

  it('crea un actor por rol del catálogo más los casos de aislamiento', () => {
    expect(Object.keys(actors).sort()).toEqual(
      [...ROLE_CODES, 'ownOrganizer', 'foreignOrganizer', 'noRole', 'anonymous'].sort(),
    );
  });

  it('cada actor con sesión obtiene 200 en /auth/me y es su propia cuenta', async () => {
    for (const actor of Object.values(actors)) {
      if (actor.key === 'anonymous') continue;
      const res = await as(actor, request(app).get('/api/v1/auth/me'));
      expect(res.status, actor.key).toBe(200);
      expect(res.body.id, actor.key).toBe(actor.userId);
    }
  });

  it('el actor anónimo no manda token y recibe 401', async () => {
    const res = await as(actors.anonymous, request(app).get('/api/v1/auth/me'));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_MISSING');
  });

  it('cada token falsificado recibe 401 y nunca 500', async () => {
    const tokens = forgeTokens({
      userId: actors.noRole.userId!,
      sessionId: actors.noRole.sessionId!,
      foreignSessionId: actors.ORGANIZER.sessionId!,
      validToken: actors.noRole.token!,
    });
    expect(Object.keys(tokens).length).toBeGreaterThanOrEqual(10);
    for (const [name, token] of Object.entries(tokens)) {
      const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);
      expect(res.status, name).toBe(401);
    }
  });

  it('los dos torneos son independientes y tienen datos propios', () => {
    expect(a.tournamentId).not.toBe(b.tournamentId);
    expect(a.gameIds).toHaveLength(2);
    expect(a.registrationIds).toHaveLength(4);
    expect(new Set([...a.gameIds, ...b.gameIds]).size).toBe(4);
  });

  it('snapshot es idéntico dos veces seguidas', async () => {
    expect(await snapshot(a.tournamentId)).toEqual(await snapshot(a.tournamentId));
  });

  it('snapshot cambia cuando se modifica una fila del torneo y no cambia con el otro torneo', async () => {
    const antesA = await snapshot(a.tournamentId);
    const antesB = await snapshot(b.tournamentId);
    await prisma.game.update({ where: { id: a.gameIds[0]! }, data: { result: 'WHITE_WINS' } });
    expect(await snapshot(a.tournamentId)).not.toEqual(antesA);
    expect(await snapshot(b.tournamentId)).toEqual(antesB);
  });
});
