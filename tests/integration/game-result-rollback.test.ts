import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { withDatabaseFault } from '../helpers/fault.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

const record = (token: string, gameId: string, body: object = { result: '1-0' }) =>
  request(app)
    .put(`/api/v1/partidas/${gameId}/resultado`)
    .set(...bearer(token))
    .send(body);

// Todo lo que un resultado puede tocar: si la operación se revierte, nada de esto cambia
async function snapshot(gameId: string, roundId: string) {
  return {
    game: await prisma.game.findUniqueOrThrow({ where: { id: gameId } }),
    round: await prisma.round.findUniqueOrThrow({ where: { id: roundId } }),
    history: await prisma.gameResultHistory.count(),
    audit: await prisma.auditLog.count(),
    events: await prisma.domainEvent.count(),
  };
}

describe('reversión atómica del resultado de una partida (RF24, RF25, RNF09, AC-11, AC-16, ADR-018)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function setup(tables = 2) {
    const round = await setupRound({ tables });
    const { token } = await sessionWithRole(app, 'ARBITER');
    return { ...round, token };
  }

  it('[AC-11] si falla la inserción del evento, el resultado, el historial y la bitácora quedan como estaban', async () => {
    const { games, round, token } = await setup();
    const before = await snapshot(games[0]!.id, round.id);

    await withDatabaseFault({ table: 'domain_events', operation: 'INSERT' }, async () => {
      await record(token, games[0]!.id).expect(500);
    });

    expect(await snapshot(games[0]!.id, round.id)).toEqual(before);
    expect(before).toMatchObject({ history: 0, audit: 0, events: 0 });
  });

  it('[AC-16] si falla la inserción de la bitácora, el resultado, el historial y el evento quedan como estaban', async () => {
    const { games, round, token } = await setup();
    const before = await snapshot(games[0]!.id, round.id);

    await withDatabaseFault({ table: 'audit_logs', operation: 'INSERT' }, async () => {
      await record(token, games[0]!.id).expect(500);
    });

    expect(await snapshot(games[0]!.id, round.id)).toEqual(before);
  });

  it('si falla el historial, no quedan ni resultado, ni bitácora, ni evento', async () => {
    const { games, round, token } = await setup();
    const before = await snapshot(games[0]!.id, round.id);

    await withDatabaseFault({ table: 'game_result_history', operation: 'INSERT' }, async () => {
      await record(token, games[0]!.id).expect(500);
    });

    expect(await snapshot(games[0]!.id, round.id)).toEqual(before);
  });

  it('[AC-11] si falla el cierre de la ronda, el último resultado y todo su rastro se revierten', async () => {
    const { games, round, token } = await setup(1);
    const before = await snapshot(games[0]!.id, round.id);

    await withDatabaseFault(
      { table: 'rounds', operation: 'UPDATE', when: `NEW.status::text = 'FINISHED'` },
      async () => {
        await record(token, games[0]!.id).expect(500);
      },
    );

    const after = await snapshot(games[0]!.id, round.id);
    expect(after).toEqual(before);
    expect(after.round.status).toBe('IN_PROGRESS');
    expect(after.round.finishedAt).toBeNull();
  });

  it('[AC-16] si falla la bitácora del cierre de la ronda, tampoco queda la bitácora del resultado', async () => {
    const { games, round, token } = await setup(1);
    const before = await snapshot(games[0]!.id, round.id);

    await withDatabaseFault(
      { table: 'audit_logs', operation: 'INSERT', when: `NEW.action = 'STATE_CHANGE'` },
      async () => {
        await record(token, games[0]!.id).expect(500);
      },
    );

    expect(await snapshot(games[0]!.id, round.id)).toEqual(before);
  });

  it('una corrección que falla deja el resultado anterior, su versión y su historial intactos', async () => {
    const { games, round, token } = await setup();
    await record(token, games[0]!.id).expect(200);
    const before = await snapshot(games[0]!.id, round.id);

    await withDatabaseFault({ table: 'domain_events', operation: 'INSERT' }, async () => {
      await record(token, games[0]!.id, { result: '0-1', reason: 'Error de captura' }).expect(500);
    });

    const after = await snapshot(games[0]!.id, round.id);
    expect(after).toEqual(before);
    expect(after.game).toMatchObject({ result: 'WHITE_WINS', version: 2 });
  });

  it('pasada la falla, el mismo envío se registra completo: la partida quedó limpia para reintentar', async () => {
    const { games, round, token } = await setup(1);
    await withDatabaseFault({ table: 'domain_events', operation: 'INSERT' }, async () => {
      await record(token, games[0]!.id).expect(500);
    });

    await record(token, games[0]!.id).expect(200);

    const after = await snapshot(games[0]!.id, round.id);
    expect(after).toMatchObject({ history: 1, audit: 2, events: 1 });
    expect(after.game).toMatchObject({ result: 'WHITE_WINS', version: 2 });
    expect(after.round.status).toBe('FINISHED');
  });
});
