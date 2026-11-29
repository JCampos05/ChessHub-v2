import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer, makeTournament } from '../helpers/factories.js';
import { enrollPlayers, makeManualRound, makeTournamentWithCategory } from '../helpers/registrations.js';

// Una persona con rol de organizador solo en OTRO torneo no puede tocar este: ni leer sus inscripciones,
// ni inscribir, ni registrar resultados, ni pedir reportes. Y los intentos no dejan rastro.

const app = createApp();
const V1 = '/api/v1';
const MISSING = '0190aaaa-0000-7000-8000-000000000099';

let organizerToken = '';
let tournamentId = '';
let categoryId = '';
let gameId = '';
let extraPlayerId = '';

async function snapshot() {
  const tournament = await prisma.tournament.findUniqueOrThrow({ where: { id: tournamentId } });
  const game = await prisma.game.findUniqueOrThrow({ where: { id: gameId } });
  return {
    status: tournament.status,
    registeredCount: tournament.registeredCount,
    registrations: await prisma.registration.count({ where: { tournamentId } }),
    games: await prisma.game.count({ where: { tournamentId } }),
    gameResult: game.result,
    gameVersion: game.version,
    auditLogs: await prisma.auditLog.count(),
    stateChanges: await prisma.stateChange.count({ where: { entityId: tournamentId } }),
  };
}

describe('[RF01-30][C-10][C-11] aislamiento de ámbito de punta a punta', () => {
  beforeAll(async () => {
    await resetDb();
    const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const { tournament, category } = await makeTournamentWithCategory({
      status: 'IN_PROGRESS',
      createdById: admin.user.id,
    });
    tournamentId = tournament.id;
    categoryId = category.id;
    const [white, black] = await enrollPlayers(tournamentId, categoryId, 2);
    await makeManualRound(tournamentId, white!.id, black!.id, { status: 'IN_PROGRESS' });
    gameId = (await prisma.game.findFirstOrThrow({ where: { tournamentId } })).id;
    extraPlayerId = (await makePlayer()).id;

    // El organizador tiene el rol, pero con ámbito en otro torneo
    const other = await makeTournament({ createdById: admin.user.id });
    const organizer = await sessionWithRole(app);
    await grantScopedRole(organizer.user.id, 'ORGANIZER', 'TOURNAMENT', other.id);
    organizerToken = organizer.token;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('sin asignación sobre el torneo, cada operación sensible responde 403 y no cambia nada', async () => {
    const before = await snapshot();
    const authorized = (req: request.Test) => req.set(...bearer(organizerToken));

    const attempts: Array<[string, request.Test]> = [
      ['leer las inscripciones', authorized(request(app).get(`${V1}/torneos/${tournamentId}/inscripciones`))],
      [
        'inscribir',
        authorized(request(app).post(`${V1}/torneos/${tournamentId}/inscripciones`)).send({
          playerId: extraPlayerId,
          categoryId,
        }),
      ],
      [
        'registrar un resultado',
        authorized(request(app).put(`${V1}/partidas/${gameId}/resultado`)).send({ result: '1-0' }),
      ],
      ['pedir un reporte', authorized(request(app).get(`${V1}/reportes/clasificacion?torneoId=${tournamentId}`))],
      ['cambiar el estado', authorized(request(app).patch(`${V1}/torneos/${tournamentId}/finalizado`)).send({})],
    ];

    for (const [name, attempt] of attempts) {
      const res = await attempt;
      expect(res.status, name).toBe(403);
      expect(res.body, name).toMatchObject({ status: 'error', statusCode: 403 });
    }
    expect(await snapshot()).toEqual(before);
  });

  it('un torneo inexistente responde 404 y no 403', async () => {
    const res = await request(app).get(`${V1}/torneos/${MISSING}/inscripciones`).set(...bearer(organizerToken));
    expect(res.status).toBe(404);
    const report = await request(app).get(`${V1}/reportes/clasificacion?torneoId=${MISSING}`).set(...bearer(organizerToken));
    expect(report.status).toBe(404);
  });

  it('sin token todo responde 401', async () => {
    await request(app).get(`${V1}/torneos/${tournamentId}/inscripciones`).expect(401);
    await request(app).put(`${V1}/partidas/${gameId}/resultado`).send({ result: '1-0' }).expect(401);
  });
});
