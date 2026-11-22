import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { roundGenerationRepository } from '../../src/modules/rounds/round-generation.repository.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeRound, makeTournament } from '../helpers/factories.js';
import { enrollPlayers, makeTournamentWithCategory } from '../helpers/registrations.js';

const app = createApp();

describe('bitácora y eventos de rondas (RF25, RN-18, AC-10, AC-15)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const roundRows = (action?: 'CREATE' | 'UPDATE' | 'DELETE_LOGICAL') =>
    prisma.auditLog.findMany({ where: { entityType: 'round', ...(action ? { action } : {}) } });
  const events = (type: string) => prisma.domainEvent.findMany({ where: { type } });
  const totals = async () => ({ audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() });
  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');

  describe('generación automática', () => {
    const generate = (token: string, tournamentId: string) =>
      request(app).post(`/api/v1/torneos/${tournamentId}/rondas/generar`).set(...bearer(token)).send({});

    async function playingTournament(players = 6) {
      const { tournament, category } = await makeTournamentWithCategory({ status: 'IN_PROGRESS' });
      await enrollPlayers(tournament.id, category.id, players);
      return tournament;
    }

    it('[RF25] una generación deja una sola fila con las mesas y un evento, sin importar el número de mesas', async () => {
      const tournament = await playingTournament(6);
      const { token, user } = await admin();

      const res = await generate(token, tournament.id).expect(201);

      const [row, ...rest] = await roundRows('CREATE');
      expect(rest).toHaveLength(0);
      expect(row).toMatchObject({
        actorId: user.id,
        entityId: res.body.id,
        before: null,
        after: { number: 1, status: 'IN_PROGRESS', pairingCount: 3, closedPreviousRound: false },
      });
      expect((row!.after as { tables: unknown[] }).tables).toHaveLength(3);
      expect(row!.requestId).toBeTruthy();
      const generated = await events('round.generated');
      expect(generated).toHaveLength(1);
      expect(generated[0]).toMatchObject({
        aggregateType: 'round',
        aggregateId: res.body.id,
        payload: { tournamentId: tournament.id, roundNumber: 1, pairingCount: 3, closedPreviousRound: false },
      });
    });

    it('una generación rechazada (409) no deja fila ni evento', async () => {
      const tournament = await playingTournament(4);
      const { token } = await admin();
      await generate(token, tournament.id).expect(201);
      const baseline = await totals();

      await generate(token, tournament.id).expect(409);

      expect(await totals()).toEqual(baseline);
    });

    it('si falla al crear una mesa, la transacción se revierte y no queda fila ni evento', async () => {
      const tournament = await playingTournament(4);
      const { token } = await admin();
      const failing = vi.spyOn(roundGenerationRepository, 'createPairing').mockRejectedValueOnce(new Error('fallo simulado'));

      try {
        await generate(token, tournament.id).expect(500);
      } finally {
        failing.mockRestore();
      }

      expect(await prisma.round.count({ where: { tournamentId: tournament.id } })).toBe(0);
      expect(await totals()).toEqual({ audit: 0, events: 0 });
    });
  });

  describe('rondas manuales', () => {
    it('[RF25] alta, edición y baja dejan una fila y sus eventos cada una', async () => {
      const tournament = await makeTournament();
      const { token } = await admin();

      const created = await request(app)
        .post('/api/v1/rondas')
        .set(...bearer(token))
        .send({ tournamentId: tournament.id, number: 1 })
        .expect(201);
      await request(app).patch(`/api/v1/rondas/${created.body.id}`).set(...bearer(token)).send({ number: 2 }).expect(200);
      await request(app).delete(`/api/v1/rondas/${created.body.id}`).set(...bearer(token)).expect(200);
      await request(app).delete(`/api/v1/rondas/${created.body.id}`).set(...bearer(token)).expect(200);

      const [create] = await roundRows('CREATE');
      const [update] = await roundRows('UPDATE');
      const [remove, ...rest] = await roundRows('DELETE_LOGICAL');
      expect(create).toMatchObject({ before: null, after: { number: 1, status: 'PENDING' } });
      expect(update).toMatchObject({ before: { number: 1 }, after: { number: 2 } });
      expect(remove).toMatchObject({ before: { isActive: true }, after: { isActive: false } });
      expect(rest).toHaveLength(0);

      const [generated] = await events('round.generated');
      expect(generated!.payload).toMatchObject({ origin: 'MANUAL', roundNumber: 1, pairingCount: 0 });
      expect((await events('tournament.structure_changed')).map((e) => (e.payload as { action: string }).action)).toEqual(
        expect.arrayContaining(['CREATE', 'UPDATE', 'DELETE_LOGICAL']),
      );
    });

    it('los rechazos (duplicada, no editable, fuera de ámbito) no dejan fila ni evento', async () => {
      const tournament = await makeTournament();
      const started = await makeRound(tournament.id, 1, { status: 'IN_PROGRESS', startedAt: new Date() });
      const { token } = await admin();
      const outsider = await sessionWithRole(app, 'ARBITER');
      const baseline = await totals();

      await request(app).post('/api/v1/rondas').set(...bearer(token)).send({ tournamentId: tournament.id, number: 1 }).expect(409);
      await request(app).patch(`/api/v1/rondas/${started.id}`).set(...bearer(token)).send({ number: 2 }).expect(409);
      await request(app).delete(`/api/v1/rondas/${started.id}`).set(...bearer(token)).expect(409);
      await request(app)
        .post('/api/v1/rondas')
        .set(...bearer(outsider.token))
        .send({ tournamentId: tournament.id, number: 2 })
        .expect(403);

      expect(await totals()).toEqual(baseline);
    });
  });
});
