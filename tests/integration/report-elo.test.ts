import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { seedStandings } from '../helpers/standings.js';

const app = createApp();

interface EloRow {
  playerId: string;
  fullName: string;
  rating: number | null;
  kFactor: number;
  estimatedChange: number | null;
  ratedGames: number;
  unratedGames: number;
}

describe('variación de Elo estimada por torneo (RF28, ADR-009)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // a (1600) gana a b (1400, K 40); d (1500 nacional) gana a c, que no tiene rating. El torneo inicia el 2026-12-05
  const scenario = async () => {
    const seeded = await seedStandings({
      players: ['a', 'b', 'c', 'd'],
      games: [
        { round: 1, white: 'a', black: 'b', result: 'WHITE_WINS' },
        { round: 1, white: 'c', black: 'd', result: 'BLACK_WINS' },
      ],
    });
    const { ids } = seeded;
    await prisma.playerRating.createMany({
      data: [
        // Vigente al inicio del torneo
        { playerId: ids.a!, system: 'FIDE', pace: 'STANDARD', value: 1600, validFrom: new Date('2026-01-01T00:00:00.000Z') },
        // Posterior al inicio: no debe usarse
        { playerId: ids.a!, system: 'FIDE', pace: 'STANDARD', value: 1700, validFrom: new Date('2027-01-01T00:00:00.000Z') },
        { playerId: ids.d!, system: 'NATIONAL', pace: 'STANDARD', value: 1500, validFrom: new Date('2026-02-01T00:00:00.000Z') },
      ],
    });
    await prisma.player.update({ where: { id: ids.b! }, data: { ratingElo: 1400, kFactor: 40 } });
    return seeded;
  };

  const estimate = async (tournamentId: string) => {
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const res = await request(app).get(`/api/v1/reportes/analitica?torneoId=${tournamentId}`).set(...bearer(token)).expect(200);
    return res.body.eloEstimate as { tournamentId: string; estimated: true; ratingAsOf: string; unratedPlayers: number; players: EloRow[] };
  };

  it('[RF28] la variación coincide con el cálculo manual, de mayor a menor y los sin rating al final', async () => {
    const { tournament, ids } = await scenario();

    const result = await estimate(tournament.id);

    // a: 20 × (1 − 0.7597) = 4.8 · d: la única rival no tiene rating, no hay partida valorada · b: 40 × (0 − 0.2403) = −9.6
    expect(result.players.map((row) => [row.playerId, row.rating, row.kFactor, row.estimatedChange])).toEqual([
      [ids.a, 1600, 20, 4.8],
      [ids.d, 1500, 20, 0],
      [ids.b, 1400, 40, -9.6],
      [ids.c, null, 20, null],
    ]);
  });

  it('[P-61] está rotulada como estimada, con la fecha del rating y los jugadores sin valorar', async () => {
    const { tournament } = await scenario();

    const result = await estimate(tournament.id);

    expect(result).toMatchObject({ tournamentId: tournament.id, estimated: true, ratingAsOf: '2026-12-05', unratedPlayers: 1 });
    expect(JSON.stringify(result)).not.toMatch(/"change"/);
  });

  it('[P-63] cuenta las partidas valoradas y las que no (rival sin rating o jugador sin rating)', async () => {
    const { tournament, ids } = await scenario();

    const { players } = await estimate(tournament.id);

    const byId = new Map(players.map((row) => [row.playerId, row]));
    expect(byId.get(ids.a!)).toMatchObject({ ratedGames: 1, unratedGames: 0 });
    expect(byId.get(ids.d!)).toMatchObject({ ratedGames: 0, unratedGames: 1 });
    expect(byId.get(ids.c!)).toMatchObject({ ratedGames: 0, unratedGames: 1 });
  });

  it('el rating usado es el de la fecha de inicio aunque existan versiones posteriores', async () => {
    const { tournament, ids } = await scenario();

    const { players } = await estimate(tournament.id);

    expect(players.find((row) => row.playerId === ids.a)?.rating).toBe(1600);
  });

  it('un descanso no mueve el rating y se informa como partida sin valorar', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b', 'c'],
      games: [
        { round: 1, white: 'a', black: 'b', result: 'DRAW' },
        { round: 1, white: 'c', black: null },
      ],
    });
    await prisma.player.update({ where: { id: ids.c! }, data: { ratingElo: 1500 } });
    await prisma.player.update({ where: { id: ids.a! }, data: { ratingElo: 1500 } });
    await prisma.player.update({ where: { id: ids.b! }, data: { ratingElo: 1500 } });

    const { players } = await estimate(tournament.id);

    expect(players.find((row) => row.playerId === ids.c)).toMatchObject({ estimatedChange: 0, ratedGames: 0, unratedGames: 1 });
    expect(players.find((row) => row.playerId === ids.a)).toMatchObject({ estimatedChange: 0, ratedGames: 1 });
  });

  it('las mesas pendientes no cuentan', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b'],
      games: [{ round: 1, white: 'a', black: 'b', result: 'PENDING' }],
      roundStatus: 'IN_PROGRESS',
    });
    await prisma.player.updateMany({ where: { id: { in: [ids.a!, ids.b!] } }, data: { ratingElo: 1500 } });

    const { players } = await estimate(tournament.id);

    expect(players.map((row) => [row.estimatedChange, row.ratedGames])).toEqual([
      [0, 0],
      [0, 0],
    ]);
  });

  it('no se guarda nada: ni ratings ni variaciones', async () => {
    const { tournament, ids } = await scenario();
    const before = await prisma.playerRating.count();

    await estimate(tournament.id);
    await estimate(tournament.id);

    expect(await prisma.playerRating.count()).toBe(before);
    expect((await prisma.player.findUniqueOrThrow({ where: { id: ids.a! } })).ratingElo).toBeNull();
  });

  it('sin torneoId la analítica no incluye la estimación', async () => {
    await scenario();
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await request(app).get('/api/v1/reportes/analitica').set(...bearer(token)).expect(200);

    expect(res.body.eloEstimate).toBeNull();
  });
});
