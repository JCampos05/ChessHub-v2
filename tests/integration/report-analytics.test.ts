import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();
const MISSING_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';

describe('analítica de los torneos del alcance (RF28, RF29, RN-07)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const analytics = (token: string, query = '') => request(app).get(`/api/v1/reportes/analitica${query}`).set(...bearer(token));

  const golden = (options: Partial<Parameters<typeof seedStandings>[0]> = {}) =>
    seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES, tournament: { roundsPlanned: 3 }, ...options });

  // Clubes, federaciones y ratings conocidos para los jugadores de la prueba dorada
  const profile = async (ids: Record<string, string>) => {
    await prisma.player.update({ where: { id: ids.p1! }, data: { clubCode: 'BTO', ratingElo: 1650 } });
    await prisma.player.update({ where: { id: ids.p2! }, data: { clubCode: 'BTO', ratingElo: 1700 } });
    await prisma.player.update({ where: { id: ids.p3! }, data: { clubCode: 'CLB', ratingElo: 1450 } });
    await prisma.player.update({ where: { id: ids.p5! }, data: { federation: 'USA' } });
  };

  it('[RF28] sin parámetros agrega los torneos del alcance y los totales coinciden con la base', async () => {
    const { tournament, ids } = await golden();
    await profile(ids);
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await analytics(token).expect(200);

    expect(res.body).toMatchObject({ tournaments: 1, players: 6 });
    expect(res.body.clubs).toEqual([
      { club: null, count: 3 },
      { club: 'BTO', count: 2 },
      { club: 'CLB', count: 1 },
    ]);
    expect(res.body.federations).toEqual([
      { federation: 'MEX', count: 5 },
      { federation: 'USA', count: 1 },
    ]);
    expect(res.body.ratings).toEqual({
      buckets: [
        { from: 1400, to: 1599, count: 1 },
        { from: 1600, to: 1799, count: 2 },
      ],
      unrated: 3,
    });

    const [white, black, draw] = await Promise.all(
      (['WHITE_WINS', 'BLACK_WINS', 'DRAW'] as const).map((result) => prisma.game.count({ where: { tournamentId: tournament.id, result } })),
    );
    expect(res.body.results).toEqual({ whiteWins: white, blackWins: black, draws: draw, pending: 0, played: 9 });
    expect([white, black, draw]).toEqual([4, 2, 3]);
    expect(res.body.rounds).toEqual([
      { roundNumber: 1, games: 3, played: 3 },
      { roundNumber: 2, games: 3, played: 3 },
      { roundNumber: 3, games: 3, played: 3 },
    ]);
    expect(res.body.registrations).toEqual([
      { tournamentId: tournament.id, categoryId: expect.any(String), active: 6, cancelled: 0 },
    ]);
    expect(res.body.eloEstimate).toBeNull();
  });

  it('[RF28] el rendimiento lista a los mejores con su nombre, puntos y porcentaje', async () => {
    const { tournament, ids } = await golden();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await analytics(token).expect(200);

    expect(res.body.performance[0]).toEqual({
      playerId: ids.p6,
      fullName: `Jugador p6 ${tournament.id}`,
      games: 3,
      points: 2.5,
      percentage: 83.3,
    });
    expect(res.body.performance).toHaveLength(6);
  });

  it('[RF28] la duración media mide desde el inicio de la ronda hasta la fecha de la partida', async () => {
    const { tournament } = await golden();
    await prisma.game.updateMany({
      where: { tournamentId: tournament.id, roundNumber: 1 },
      data: { playedAt: new Date('2026-12-05T10:30:00.000Z') },
    });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await analytics(token).expect(200);

    expect(res.body.duration).toEqual({ averageMinutes: 30, games: 3 });
  });

  it('[RF28] el cuadro de honor solo trae torneos finalizados, con los tres primeros de cada categoría', async () => {
    const { tournament, ids, categoryIds } = await golden();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    expect((await analytics(token).expect(200)).body.honor).toEqual([]);

    await request(app).patch(`/api/v1/torneos/${tournament.id}/finalizado`).set(...bearer(token)).send({}).expect(200);
    const res = await analytics(token).expect(200);

    expect(res.body.honor).toEqual([
      {
        tournamentId: tournament.id,
        categoryId: categoryIds.get('A'),
        podium: [
          { playerId: ids.p6, fullName: `Jugador p6 ${tournament.id}`, position: 1, points: 2.5 },
          { playerId: ids.p1, fullName: `Jugador p1 ${tournament.id}`, position: 2, points: 2 },
          { playerId: ids.p4, fullName: `Jugador p4 ${tournament.id}`, position: 3, points: 2 },
        ],
      },
    ]);
  });

  describe('filtros', () => {
    it('torneoId deja solo ese torneo', async () => {
      const first = await golden();
      await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const all = await analytics(token).expect(200);
      const one = await analytics(token, `?torneoId=${first.tournament.id}`).expect(200);

      expect(all.body).toMatchObject({ tournaments: 2, players: 12 });
      expect(one.body).toMatchObject({ tournaments: 1, players: 6 });
      expect(one.body.results.played).toBe(9);
    });

    it('desde y hasta filtran por la fecha de inicio del torneo', async () => {
      await golden({ tournament: { startDate: new Date('2026-03-01T00:00:00.000Z'), endDate: new Date('2026-03-02T00:00:00.000Z') } });
      await golden({ tournament: { startDate: new Date('2026-09-01T00:00:00.000Z'), endDate: new Date('2026-09-02T00:00:00.000Z') } });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await analytics(token, '?desde=2026-08-01&hasta=2026-10-01').expect(200);

      expect(res.body).toMatchObject({ tournaments: 1, players: 6 });
    });

    it('categoriaId deja solo la categoría: sus inscripciones, jugadores y partidas', async () => {
      const { categoryIds } = await golden({ categories: { p2: 'B', p3: 'B', p5: 'B' } });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await analytics(token, `?categoriaId=${categoryIds.get('B')}`).expect(200);

      expect(res.body).toMatchObject({ tournaments: 1, players: 3 });
      expect(res.body.registrations).toEqual([
        { tournamentId: expect.any(String), categoryId: categoryIds.get('B'), active: 3, cancelled: 0 },
      ]);
      expect(res.body.results).toMatchObject({ whiteWins: 2, blackWins: 2, draws: 1, played: 5 });
    });

    it('acepta los alias en inglés', async () => {
      const { tournament } = await golden();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await request(app)
        .get(`/api/v1/reports/analytics?tournamentId=${tournament.id}`)
        .set(...bearer(token))
        .expect(200);

      expect(res.body.tournaments).toBe(1);
    });

    it('422 con parámetros inválidos', async () => {
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      await analytics(token, '?torneoId=abc').expect(422);
      await analytics(token, '?desde=2026-07-01&hasta=2026-06-01').expect(422);
      await analytics(token, '?categoriaId=x').expect(422);
    });
  });

  it('[RF29] un alcance vacío devuelve ceros, no un error', async () => {
    await golden();
    const { token, user } = await sessionWithRole(app);
    await grantScopedRole(user.id, 'STATE_ADMIN', 'STATE', MISSING_ID);

    const res = await analytics(token).expect(200);

    expect(res.body).toMatchObject({
      tournaments: 0,
      players: 0,
      clubs: [],
      federations: [],
      ratings: { buckets: [], unrated: 0 },
      results: { whiteWins: 0, blackWins: 0, draws: 0, pending: 0, played: 0 },
      rounds: [],
      duration: { averageMinutes: null, games: 0 },
      registrations: [],
      performance: [],
      honor: [],
      eloEstimate: null,
    });
  });

  it('un filtro sin torneos que lo cumplan también devuelve ceros', async () => {
    await golden();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await analytics(token, '?hasta=2020-01-01').expect(200);

    expect(res.body).toMatchObject({ tournaments: 0, players: 0, results: { played: 0 } });
  });

  describe('permisos y ámbito', () => {
    it('401 sin token', async () => {
      await request(app).get('/api/v1/reportes/analitica').expect(401);
    });

    it('403 FORBIDDEN sin rol, y para tesorería (que solo ve el balance)', async () => {
      for (const role of [undefined, 'TREASURER', 'ARBITER']) {
        const { token } = await sessionWithRole(app, role);
        const res = await analytics(token).expect(403);
        expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
      }
    });

    it('[C-10] un organizador solo agrega sus torneos, nunca los ajenos', async () => {
      const { tournament: assigned } = await golden();
      await golden();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);

      const res = await analytics(token).expect(200);

      expect(res.body.tournaments).toBe(1);
      expect(res.body.registrations.map((row: { tournamentId: string }) => row.tournamentId)).toEqual([assigned.id]);
    });

    it('403 OUT_OF_SCOPE con el torneo de otro y 404 con uno inexistente', async () => {
      const { tournament: assigned } = await golden();
      const { tournament: foreign } = await golden();
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.id);

      const res = await analytics(token, `?torneoId=${foreign.id}`).expect(403);
      await analytics(token, `?torneoId=${MISSING_ID}`).expect(404);

      expect(res.body).toMatchObject({ code: 'OUT_OF_SCOPE' });
    });
  });

  it('[RN-07] ninguna parte de la respuesta lleva teléfono, correo, nacimiento ni identificaciones', async () => {
    const { tournament, ids } = await golden();
    await prisma.player.update({
      where: { id: ids.p1! },
      data: {
        phone: '6671234567',
        email: 'privado-p1@correo.test',
        birthDate: new Date('2011-07-08T00:00:00.000Z'),
        nationalId: 'CURP-SECRETA-P1',
        fideId: '9988776',
      },
    });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    await request(app).patch(`/api/v1/torneos/${tournament.id}/finalizado`).set(...bearer(token)).send({}).expect(200);

    const res = await analytics(token, `?torneoId=${tournament.id}`).expect(200);

    const text = JSON.stringify(res.body);
    for (const secret of ['6671234567', 'privado-p1@correo.test', '2011-07-08', 'CURP-SECRETA-P1', '9988776']) {
      expect(text).not.toContain(secret);
    }
    // No vacuidad: el jugador aparece en el rendimiento y en el cuadro de honor
    expect(text).toContain(`Jugador p1 ${tournament.id}`);
  });
});
