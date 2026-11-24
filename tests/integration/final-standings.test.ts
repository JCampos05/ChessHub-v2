import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { rankStandings } from '../../src/domain/tiebreaks/standings.js';
import { reportRepository } from '../../src/modules/reporting/report.repository.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeRound } from '../helpers/factories.js';
import { withDatabaseFault } from '../helpers/fault.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();

describe('clasificación final congelada al finalizar el torneo (RF-RES-06, RN-18)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const finalize = (token: string, tournamentId: string) =>
    request(app).patch(`/api/v1/torneos/${tournamentId}/finalizado`).set(...bearer(token)).send({});

  // Torneo en juego con sus tres rondas terminadas, listo para finalizar
  const goldenTournament = () =>
    seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES, tournament: { status: 'IN_PROGRESS', roundsPlanned: 3 } });

  const frozen = (tournamentId: string) =>
    prisma.finalStanding.findMany({ where: { tournamentId }, orderBy: { position: 'asc' } });

  it('[RF-RES-06] al finalizar guarda una fila por jugador con la posición, los puntos y los desempates', async () => {
    const { tournament, ids } = await goldenTournament();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    await finalize(token, tournament.id).expect(200);

    const rows = await frozen(tournament.id);
    expect(rows.map((row) => [row.playerId, row.position, row.points.toNumber()])).toEqual([
      [ids.p6, 1, 2.5],
      [ids.p1, 2, 2],
      [ids.p4, 3, 2],
      [ids.p2, 4, 2],
      [ids.p3, 5, 0.5],
      [ids.p5, 6, 0],
    ]);
    const byPlayer = new Map(rows.map((row) => [row.playerId, row.tiebreaks]));
    expect(byPlayer.get(ids.p1!)).toEqual({ BUCHHOLZ: 6.5 });
    expect(byPlayer.get(ids.p4!)).toEqual({ BUCHHOLZ: 2.5, BUCHHOLZ_CUT1: 2.5, SONNEBORN_BERGER: 1.25 });
    expect(byPlayer.get(ids.p2!)).toEqual({ BUCHHOLZ: 2.5, BUCHHOLZ_CUT1: 2.5, SONNEBORN_BERGER: 0.5 });
    expect(byPlayer.get(ids.p6!)).toEqual({});
  });

  it('[RF-RES-06] la copia coincide con la clasificación derivada de los mismos datos', async () => {
    const { tournament } = await goldenTournament();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const { players, history } = await reportRepository.loadStandingsInput(prisma, tournament.id);
    const derived = rankStandings(players, history);

    await finalize(token, tournament.id).expect(200);

    const rows = await frozen(tournament.id);
    expect(rows.map((row) => [row.playerId, row.position, row.points.toNumber(), row.tiebreaks])).toEqual(
      derived.map((row) => [row.playerId, row.position, row.points, row.tiebreaks]),
    );
    expect(rows).toHaveLength(derived.length);
  });

  it('[RNF09] la bitácora del cambio de estado informa cuántos jugadores se congelaron', async () => {
    const { tournament } = await goldenTournament();
    const { token, user } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    await finalize(token, tournament.id).expect(200);

    const row = await prisma.auditLog.findFirstOrThrow({
      where: { entityType: 'tournament', entityId: tournament.id, action: 'STATE_CHANGE' },
    });
    expect(row.actorId).toBe(user.id);
    expect(row.after).toMatchObject({ status: 'FINISHED', frozenStandings: 6 });
  });

  it('[RF-RES-06] un torneo finalizado sin jugadores termina sin filas', async () => {
    const tournament = (await seedStandings({ players: [], games: [], tournament: { status: 'IN_PROGRESS' } })).tournament;
    await makeRound(tournament.id, 1, { status: 'FINISHED', startedAt: new Date(), finishedAt: new Date() });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    await finalize(token, tournament.id).expect(200);

    expect(await frozen(tournament.id)).toEqual([]);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { entityId: tournament.id, action: 'STATE_CHANGE' } });
    expect(row.after).toMatchObject({ status: 'FINISHED', frozenStandings: 0 });
  });

  it('las demás transiciones no escriben copia ni agregan frozenStandings', async () => {
    const { tournament } = await goldenTournament();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    await request(app)
      .patch(`/api/v1/torneos/${tournament.id}/cancelado`)
      .set(...bearer(token))
      .send({ motivo: 'Cancelado en la prueba' })
      .expect(200);

    expect(await frozen(tournament.id)).toEqual([]);
    const row = await prisma.auditLog.findFirstOrThrow({ where: { entityId: tournament.id, action: 'STATE_CHANGE' } });
    expect(row.after).not.toHaveProperty('frozenStandings');
  });

  it('[RNF-01] si falla la copia, el cambio de estado, la bitácora y el evento se revierten juntos', async () => {
    const { tournament } = await goldenTournament();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const before = {
      audit: await prisma.auditLog.count(),
      events: await prisma.domainEvent.count(),
      changes: await prisma.stateChange.count(),
    };

    await withDatabaseFault({ table: 'final_standings', operation: 'INSERT' }, async () => {
      await finalize(token, tournament.id).expect(500);
    });

    expect((await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).status).toBe('IN_PROGRESS');
    expect(await frozen(tournament.id)).toEqual([]);
    expect({
      audit: await prisma.auditLog.count(),
      events: await prisma.domainEvent.count(),
      changes: await prisma.stateChange.count(),
    }).toEqual(before);

    // Sin el fallo, el reintento funciona
    await finalize(token, tournament.id).expect(200);
    expect(await frozen(tournament.id)).toHaveLength(6);
  });

  it('[RNF-01] dos finalizaciones simultáneas dejan una sola copia y una respuesta 422', async () => {
    const { tournament } = await goldenTournament();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const responses = await Promise.all([finalize(token, tournament.id), finalize(token, tournament.id)]);

    expect(responses.map((res) => res.status).sort()).toEqual([200, 422]);
    expect(await frozen(tournament.id)).toHaveLength(6);
  });

  it('[RN-18] la copia no cambia aunque se modifiquen los resultados por SQL, y no se puede borrar', async () => {
    const { tournament } = await goldenTournament();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    await finalize(token, tournament.id).expect(200);
    const before = await frozen(tournament.id);

    await prisma.game.updateMany({ where: { tournamentId: tournament.id }, data: { result: 'BLACK_WINS' } });

    expect(await frozen(tournament.id)).toEqual(before);
    await expect(prisma.finalStanding.deleteMany({ where: { tournamentId: tournament.id } })).rejects.toThrow(/es de solo inserción/);
    expect(await frozen(tournament.id)).toEqual(before);
  });

  it('[RF-RES-05] con el torneo finalizado, corregir un resultado responde 409', async () => {
    const { tournament, ids } = await goldenTournament();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    await finalize(token, tournament.id).expect(200);
    const game = await prisma.game.findFirstOrThrow({
      where: { tournamentId: tournament.id, whitePlayerId: ids.p1!, blackPlayerId: ids.p2! },
    });

    const res = await request(app)
      .put(`/api/v1/partidas/${game.id}/resultado`)
      .set(...bearer(token))
      .send({ result: '0-1' })
      .expect(409);

    expect(res.body).toMatchObject({ status: 'error', code: 'ROUND_NOT_IN_PROGRESS' });
    expect((await prisma.game.findUniqueOrThrow({ where: { id: game.id } })).result).toBe('WHITE_WINS');
    expect(await frozen(tournament.id)).toHaveLength(6);
  });
});
