import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

const put = (token: string, id: string, body: object) =>
  request(app)
    .put(`/api/v1/partidas/${id}/resultado`)
    .set(...bearer(token))
    .send(body);

describe('concurrencia del resultado (RF-RES-05, RF-RES-08, RNF03)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('[AC-04] dos capturas con la misma versión a la vez: una gana (200) y la otra recibe 409 VERSION_CONFLICT', async () => {
    const { games } = await setupRound({ tables: 2 });
    const { token } = await sessionWithRole(app, 'ARBITER');

    const responses = await Promise.all([
      put(token, games[0]!.id, { result: '1-0', version: 1 }),
      put(token, games[0]!.id, { result: '0-1', version: 1 }),
    ]);

    expect(responses.map((res) => res.status).sort()).toEqual([200, 409]);
    expect(responses.find((res) => res.status === 409)?.body.code).toBe('VERSION_CONFLICT');
    const game = await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } });
    expect(game.version).toBe(2);
    expect(await prisma.gameResultHistory.count()).toBe(1);
    expect(await prisma.auditLog.count({ where: { action: 'RESULT' } })).toBe(1);
    expect(await prisma.domainEvent.count({ where: { type: 'game.result_recorded' } })).toBe(1);
  });

  it('muchas capturas con la misma versión: exactamente una se aplica y ninguna da 500', async () => {
    const { games } = await setupRound({ tables: 2 });
    const { token } = await sessionWithRole(app, 'ARBITER');
    const results = ['1-0', '0-1', 'tablas', '1-0', '0-1', 'tablas'];

    const responses = await Promise.all(results.map((result) => put(token, games[0]!.id, { result, version: 1 })));

    expect(responses.filter((res) => res.status === 200)).toHaveLength(1);
    expect(responses.filter((res) => res.status === 409)).toHaveLength(5);
    expect(await prisma.gameResultHistory.count()).toBe(1);
  });

  it('varias capturas sin versión sobre la misma partida se aplican en orden y todas quedan en el historial', async () => {
    const { games } = await setupRound({ tables: 2 });
    const { token } = await sessionWithRole(app, 'ARBITER');

    const responses = await Promise.all(['1-0', '0-1', 'tablas'].map((result) => put(token, games[0]!.id, { result })));

    expect(responses.map((res) => res.status)).toEqual([200, 200, 200]);
    const game = await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } });
    expect(game.version).toBe(4);
    const history = await prisma.gameResultHistory.findMany({ orderBy: [{ createdAt: 'asc' }, { id: 'asc' }] });
    expect(history).toHaveLength(3);
    // La cadena es consistente: cada cambio parte del resultado en que terminó el anterior
    expect(history[0]!.previousResult).toBe('PENDING');
    expect(history[0]!.isCorrection).toBe(false);
    expect(history[1]!.previousResult).toBe(history[0]!.newResult);
    expect(history[2]!.previousResult).toBe(history[1]!.newResult);
    expect(history[1]!.isCorrection && history[2]!.isCorrection).toBe(true);
    expect(game.result).toBe(history[2]!.newResult);
  });

  it('varias partidas de la ronda resueltas a la vez cierran la ronda una sola vez', async () => {
    const { games, round, tournament } = await setupRound({ tables: 6 });
    const { token } = await sessionWithRole(app, 'ARBITER');

    const responses = await Promise.all(games.map((game, index) => put(token, game.id, { result: index % 2 === 0 ? '1-0' : '0-1' })));

    expect(responses.map((res) => res.status)).toEqual(Array(6).fill(200));
    expect((await prisma.round.findUniqueOrThrow({ where: { id: round.id } })).status).toBe('FINISHED');
    expect(await prisma.auditLog.count({ where: { entityType: 'round', action: 'STATE_CHANGE' } })).toBe(1);
    const events = await prisma.domainEvent.findMany({ where: { type: 'game.result_recorded' } });
    expect(events).toHaveLength(6);
    expect(events.filter((event) => (event.payload as { roundFinished: boolean }).roundFinished)).toHaveLength(1);
    expect(await prisma.game.count({ where: { result: 'PENDING' } })).toBe(0);
    expect((await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe('ROUND_IN_PROGRESS');
  });

  it('un resultado y un cambio de estado del torneo a la vez terminan sin 500 y sin descuadrar la ronda', async () => {
    const { games, round, tournament } = await setupRound({ tables: 1 });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const [result, state] = await Promise.all([
      put(token, games[0]!.id, { result: '1-0' }),
      request(app)
        .patch(`/api/v1/torneos/${tournament.id}/estado`)
        .set(...bearer(token))
        .send({ estado: 'IN_PROGRESS' }),
    ]);

    expect(result.status).toBeLessThan(500);
    expect(state.status).toBeLessThan(500);
    // Si el estado ganó el candado, la ronda ya estaba cerrada o la partida ya tenía resultado: nunca queda a medias
    const game = await prisma.game.findUniqueOrThrow({ where: { id: games[0]!.id } });
    const finalRound = await prisma.round.findUniqueOrThrow({ where: { id: round.id } });
    if (game.result === 'WHITE_WINS') expect(finalRound.status).toBe('FINISHED');
    else expect(finalRound.status).toBe('IN_PROGRESS');
  });
});
