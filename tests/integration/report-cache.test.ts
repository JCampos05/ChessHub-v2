import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { reportRepository } from '../../src/modules/reporting/report.repository.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();

describe('caché de posiciones de torneos en curso (RNF-08, RNF04)', () => {
  beforeEach(resetDb);
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Torneo con una ronda en curso: dos partidas por jugar
  const live = () =>
    seedStandings({
      players: ['p1', 'p2', 'p3', 'p4'],
      games: [
        { round: 1, white: 'p1', black: 'p2', result: 'PENDING' },
        { round: 1, white: 'p3', black: 'p4', result: 'PENDING' },
      ],
      tournament: { status: 'ROUND_IN_PROGRESS' },
      roundStatus: 'IN_PROGRESS',
    });

  const read = (token: string, tournamentId: string) =>
    request(app).get(`/api/v1/reportes/clasificacion?torneoId=${tournamentId}`).set(...bearer(token));

  const winnerOf = (body: { data: Array<{ position: number; points: number; player: { id: string } }> }) =>
    body.data.find((row) => row.points === 1)?.player.id;

  const record = (token: string, gameId: string, result: string) =>
    request(app).put(`/api/v1/partidas/${gameId}/resultado`).set(...bearer(token)).send({ result });

  it('[RNF-08] la segunda lectura sale de la caché y no vuelve a leer la base', async () => {
    const { tournament } = await live();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');

    const first = await read(token, tournament.id).expect(200);
    const second = await read(token, tournament.id).expect(200);

    expect(spy).toHaveBeenCalledTimes(1);
    expect(second.body).toEqual(first.body);
  });

  it('cada combinación de filtros tiene su propia entrada', async () => {
    const { tournament } = await live();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');

    await read(token, tournament.id).expect(200);
    await request(app).get(`/api/v1/reportes/clasificacion?torneoId=${tournament.id}&desempates=wins`).set(...bearer(token)).expect(200);
    await request(app).get(`/api/v1/torneos/${tournament.id}/clasificacion`).set(...bearer(token)).expect(200);

    // Dos entradas: la de orden por omisión (que comparten las dos rutas) y la de «wins»
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('registrar un resultado invalida la caché y la clasificación refleja el cambio', async () => {
    const { tournament, ids } = await live();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const game = await prisma.game.findFirstOrThrow({ where: { tournamentId: tournament.id, whitePlayerId: ids.p1! } });
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');

    expect(winnerOf((await read(token, tournament.id).expect(200)).body)).toBeUndefined();
    await record(token, game.id, 'WHITE_WINS').expect(200);
    const after = await read(token, tournament.id).expect(200);

    expect(winnerOf(after.body)).toBe(ids.p1);
    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('corregir un resultado invalida la caché', async () => {
    const { tournament, ids } = await live();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const game = await prisma.game.findFirstOrThrow({ where: { tournamentId: tournament.id, whitePlayerId: ids.p1! } });
    await record(token, game.id, 'WHITE_WINS').expect(200);
    expect(winnerOf((await read(token, tournament.id).expect(200)).body)).toBe(ids.p1);

    await record(token, game.id, 'BLACK_WINS').expect(200);

    expect(winnerOf((await read(token, tournament.id).expect(200)).body)).toBe(ids.p2);
  });

  it('cancelar una inscripción invalida la caché', async () => {
    const { tournament, ids } = await live();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const registration = await prisma.registration.findFirstOrThrow({ where: { tournamentId: tournament.id, playerId: ids.p4! } });
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');
    await read(token, tournament.id).expect(200);

    await request(app).delete(`/api/v1/torneos/${tournament.id}/inscripciones/${registration.id}`).set(...bearer(token)).expect(200);
    await read(token, tournament.id).expect(200);

    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('un cambio de estado invalida la caché', async () => {
    const { tournament } = await live();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');
    await read(token, tournament.id).expect(200);

    await request(app).patch(`/api/v1/torneos/${tournament.id}/cancelado`).set(...bearer(token)).send({ reason: 'Prueba' }).expect(200);
    await read(token, tournament.id).expect(200);

    expect(spy).toHaveBeenCalledTimes(2);
  });

  it('una operación rechazada no invalida la caché', async () => {
    const { tournament, ids } = await live();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const game = await prisma.game.findFirstOrThrow({ where: { tournamentId: tournament.id, whitePlayerId: ids.p1! } });
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');
    await read(token, tournament.id).expect(200);

    await record(token, game.id, 'no-es-un-resultado').expect(400);
    await read(token, tournament.id).expect(200);

    expect(spy).toHaveBeenCalledTimes(1);
  });

  it('un torneo finalizado se sirve de su copia y no usa la caché', async () => {
    const { tournament } = await seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES, tournament: { roundsPlanned: 3 } });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    await request(app).patch(`/api/v1/torneos/${tournament.id}/finalizado`).set(...bearer(token)).send({}).expect(200);
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');

    await read(token, tournament.id).expect(200);
    await read(token, tournament.id).expect(200);

    expect(spy).not.toHaveBeenCalled();
  });

  it('un torneo finalizado sin copia se deriva en cada lectura, sin caché', async () => {
    const { tournament } = await seedStandings({
      players: GOLDEN_PLAYERS,
      games: GOLDEN_GAMES,
      tournament: { status: 'FINISHED' },
    });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const spy = vi.spyOn(reportRepository, 'loadStandingsInput');

    await read(token, tournament.id).expect(200);
    await read(token, tournament.id).expect(200);

    expect(spy).toHaveBeenCalledTimes(2);
  });
});
