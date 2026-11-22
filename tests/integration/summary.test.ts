import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { recomputeSummary } from '../../src/modules/events/event.projection.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';
import { enrollPlayers } from '../helpers/registrations.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();
const MISSING = '0190aaaa-0000-7000-8000-000000000099';

describe('GET /torneos/:id/resumen (RF26, RNF09, AC-20, AC-21, AC-22)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const summary = (token: string, id: string, path = 'torneos/:id/resumen') =>
    request(app)
      .get(`/api/v1/${path.replace(':id', id)}`)
      .set(...bearer(token));

  // Torneo con 4 inscritos y una ronda de 3 mesas en curso
  async function populated() {
    const { tournament, games } = await setupRound({ tables: 3 });
    const category = await prisma.category.create({ data: { name: 'Absoluta de resumen' } });
    await prisma.tournamentCategory.create({ data: { tournamentId: tournament.id, categoryId: category.id } });
    await enrollPlayers(tournament.id, category.id, 4);
    return { tournament, games };
  }

  describe('acceso (AC-22)', () => {
    it('401 sin token', async () => {
      await request(app).get(`/api/v1/torneos/${MISSING}/resumen`).expect(401);
    });

    it('404 con id mal formado, inexistente o de un torneo dado de baja', async () => {
      const { token } = await sessionWithRole(app);
      const inactive = await makeTournament({ isActive: false });

      await summary(token, 'no-es-uuid').expect(404);
      await summary(token, MISSING).expect(404);
      await summary(token, inactive.id).expect(404);
    });

    it('cualquier usuario autenticado lo lee, también con el alias en inglés', async () => {
      const { tournament } = await populated();
      const { token } = await sessionWithRole(app, 'PLAYER');

      await summary(token, tournament.id).expect(200);
      await summary(token, tournament.id, 'tournaments/:id/summary').expect(200);
    });
  });

  describe('contenido (AC-20, AC-21)', () => {
    it('un torneo sin actividad responde con ceros y se reconstruye al vuelo', async () => {
      const tournament = await makeTournament();
      const { token } = await sessionWithRole(app);

      const res = await summary(token, tournament.id).expect(200);

      expect(res.body).toMatchObject({
        tournamentId: tournament.id,
        registrations: 0,
        roundsGenerated: 0,
        roundsFinished: 0,
        gamesPlayed: 0,
        gamesPending: 0,
        lastEventAt: null,
      });
      expect(await prisma.tournamentSummary.count({ where: { tournamentId: tournament.id } })).toBe(1);
    });

    it('[AC-20] coincide con las tablas: inscripciones, rondas y partidas con y sin resultado', async () => {
      const { tournament, games } = await populated();
      await prisma.game.update({ where: { id: games[0]!.id }, data: { result: 'WHITE_WINS' } });
      await prisma.game.update({ where: { id: games[1]!.id }, data: { result: 'DRAW' } });
      const { token } = await sessionWithRole(app);
      await recomputeSummary(tournament.id);

      const res = await summary(token, tournament.id).expect(200);

      expect(res.body).toMatchObject({
        registrations: 4,
        roundsGenerated: 1,
        roundsFinished: 0,
        gamesPlayed: 2,
        gamesPending: 1,
      });
    });

    it('no cuenta inscripciones canceladas, rondas inactivas ni partidas dadas de baja', async () => {
      const { tournament, games } = await populated();
      await prisma.registration.updateMany({ where: { tournamentId: tournament.id }, data: { status: 'CANCELLED' } });
      await prisma.game.update({ where: { id: games[2]!.id }, data: { isActive: false } });
      await prisma.round.create({ data: { tournamentId: tournament.id, number: 2, isActive: false } });
      const { token } = await sessionWithRole(app);
      await recomputeSummary(tournament.id);

      const res = await summary(token, tournament.id).expect(200);

      expect(res.body).toMatchObject({ registrations: 0, roundsGenerated: 1, gamesPending: 2, gamesPlayed: 0 });
    });

    it('lee la fila guardada sin recalcular y vuelve a cuadrar tras un recálculo', async () => {
      const { tournament, games } = await populated();
      const { token } = await sessionWithRole(app);
      await recomputeSummary(tournament.id);
      await prisma.game.update({ where: { id: games[0]!.id }, data: { result: 'BLACK_WINS' } });

      const stale = await summary(token, tournament.id).expect(200);
      await recomputeSummary(tournament.id);
      const fresh = await summary(token, tournament.id).expect(200);

      expect(stale.body).toMatchObject({ gamesPlayed: 0, gamesPending: 3 });
      expect(fresh.body).toMatchObject({ gamesPlayed: 1, gamesPending: 2 });
    });

    it('[AC-21] con la fila borrada se reconstruye con los valores correctos', async () => {
      const { tournament } = await populated();
      const { token } = await sessionWithRole(app);
      await recomputeSummary(tournament.id);
      await prisma.tournamentSummary.delete({ where: { tournamentId: tournament.id } });

      const res = await summary(token, tournament.id).expect(200);

      expect(res.body).toMatchObject({ registrations: 4, roundsGenerated: 1, gamesPending: 3, gamesPlayed: 0 });
    });

    it('[RNF09] solo contiene identificadores y conteos, sin datos de personas', async () => {
      const { tournament } = await populated();
      const { token } = await sessionWithRole(app);

      const res = await summary(token, tournament.id).expect(200);

      expect(Object.keys(res.body).sort()).toEqual(
        ['gamesPending', 'gamesPlayed', 'lastEventAt', 'registrations', 'roundsFinished', 'roundsGenerated', 'tournamentId', 'updatedAt'].sort(),
      );
    });
  });

  describe('recálculo (ADR-020)', () => {
    it('devuelve null para un torneo inexistente o dado de baja', async () => {
      const inactive = await makeTournament({ isActive: false });

      expect(await recomputeSummary(MISSING)).toBeNull();
      expect(await recomputeSummary(inactive.id)).toBeNull();
      expect(await prisma.tournamentSummary.count()).toBe(0);
    });

    it('dos o más recálculos simultáneos no fallan y dejan una sola fila con los valores correctos', async () => {
      const { tournament } = await populated();

      const results = await Promise.all(Array.from({ length: 8 }, () => recomputeSummary(tournament.id)));

      expect(results.every((row) => row !== null)).toBe(true);
      expect(await prisma.tournamentSummary.count()).toBe(1);
      expect(await prisma.tournamentSummary.findUniqueOrThrow({ where: { tournamentId: tournament.id } })).toMatchObject({
        registrationsActive: 4,
        roundsGenerated: 1,
        gamesPending: 3,
      });
    });

    it('un recálculo que corre durante un cambio no deja un valor atrasado: el último siempre ve el estado final', async () => {
      const { tournament, games } = await populated();
      await recomputeSummary(tournament.id);

      await Promise.all([
        prisma.game.update({ where: { id: games[0]!.id }, data: { result: 'WHITE_WINS' } }),
        recomputeSummary(tournament.id),
      ]);
      await Promise.all([recomputeSummary(tournament.id), recomputeSummary(tournament.id)]);

      expect(await prisma.tournamentSummary.findUniqueOrThrow({ where: { tournamentId: tournament.id } })).toMatchObject({
        gamesPlayed: 1,
        gamesPending: 2,
      });
    });

    it('la marca del último evento solo avanza: uno atrasado no la retrocede', async () => {
      const { tournament } = await populated();
      const recent = { id: randomUUID(), occurredAt: new Date('2026-03-05T10:00:00Z') };
      const late = { id: randomUUID(), occurredAt: new Date('2026-03-01T10:00:00Z') };

      await recomputeSummary(tournament.id, recent);
      const after = await recomputeSummary(tournament.id, late);

      expect(after).toMatchObject({ lastEventId: recent.id, lastEventAt: recent.occurredAt });
    });
  });
});
