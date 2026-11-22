import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { withDatabaseFault } from '../helpers/fault.js';
import { makePlayer } from '../helpers/factories.js';
import { enrollPlayers, makeTournamentWithCategory } from '../helpers/registrations.js';

const app = createApp();

const newTournament = {
  name: 'Torneo de reversión',
  startDate: '2026-12-05',
  endDate: '2026-12-06',
  venue: 'Casa de la Cultura',
  city: 'Los Mochis',
  roundsPlanned: 7,
  maxPlayers: 80,
  timeControl: '25+5',
};

const traces = async () => ({ audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() });

// Las dos escrituras que acompañan a cada operación: si cualquiera falla, la operación entera se revierte
const FAULTS = [
  ['el evento', { table: 'domain_events', operation: 'INSERT' }],
  ['la bitácora', { table: 'audit_logs', operation: 'INSERT' }],
] as const;

describe('reversión atómica de operaciones de torneo, inscripción y ronda (RF24, RF25, RNF09, AC-11, AC-16, ADR-018)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');

  describe.each(FAULTS)('si falla %s', (_name, fault) => {
    describe('torneos', () => {
      it('el alta no deja el torneo ni rastro', async () => {
        const { token } = await admin();

        await withDatabaseFault(fault, async () => {
          await request(app).post('/api/v1/torneos').set(...bearer(token)).send(newTournament).expect(500);
        });

        expect(await prisma.tournament.count()).toBe(0);
        expect(await traces()).toEqual({ audit: 0, events: 0 });
      });

      it('la edición conserva los valores anteriores', async () => {
        const { token } = await admin();
        const created = await request(app).post('/api/v1/torneos').set(...bearer(token)).send(newTournament).expect(201);
        const before = await prisma.tournament.findUniqueOrThrow({ where: { id: created.body.id } });
        const baseline = await traces();

        await withDatabaseFault(fault, async () => {
          await request(app)
            .patch(`/api/v1/torneos/${created.body.id}`)
            .set(...bearer(token))
            .send({ name: 'Nombre que no debe quedar', maxPlayers: 40 })
            .expect(500);
        });

        expect(await prisma.tournament.findUniqueOrThrow({ where: { id: created.body.id } })).toEqual(before);
        expect(await traces()).toEqual(baseline);
      });

      it('vincular una categoría no la deja vinculada', async () => {
        const { token } = await admin();
        const created = await request(app).post('/api/v1/torneos').set(...bearer(token)).send(newTournament).expect(201);
        const category = await prisma.category.create({ data: { name: 'Absoluta de reversión' } });
        const baseline = await traces();

        await withDatabaseFault(fault, async () => {
          await request(app)
            .put(`/api/v1/torneos/${created.body.id}/categorias/${category.id}`)
            .set(...bearer(token))
            .expect(500);
        });

        expect(await prisma.tournamentCategory.count()).toBe(0);
        expect(await traces()).toEqual(baseline);
      });
    });

    describe('inscripciones', () => {
      it('el alta no ocupa folio ni cupo ni deja inscripción', async () => {
        const { tournament, category } = await makeTournamentWithCategory();
        const player = await makePlayer();
        const { token } = await admin();
        const before = await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } });

        await withDatabaseFault(fault, async () => {
          await request(app)
            .post(`/api/v1/torneos/${tournament.id}/inscripciones`)
            .set(...bearer(token))
            .send({ playerId: player.id, categoryId: category.id })
            .expect(500);
        });

        expect(await prisma.registration.count()).toBe(0);
        const after = await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } });
        expect(after).toMatchObject({
          registeredCount: before.registeredCount,
          registrationCounter: before.registrationCounter,
        });
        expect(await traces()).toEqual({ audit: 0, events: 0 });
        // Pasada la falla, la misma inscripción se completa con el primer folio
        const retry = await request(app)
          .post(`/api/v1/torneos/${tournament.id}/inscripciones`)
          .set(...bearer(token))
          .send({ playerId: player.id, categoryId: category.id })
          .expect(201);
        expect(retry.body.folio).toBe(1);
      });

      it('la cancelación deja la inscripción activa y el cupo ocupado', async () => {
        const { tournament, category } = await makeTournamentWithCategory();
        const [player] = await enrollPlayers(tournament.id, category.id, 1);
        const registration = await prisma.registration.findFirstOrThrow({ where: { playerId: player!.id } });
        const { token } = await admin();
        const before = await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } });

        await withDatabaseFault(fault, async () => {
          await request(app)
            .delete(`/api/v1/torneos/${tournament.id}/inscripciones/${registration.id}`)
            .set(...bearer(token))
            .expect(500);
        });

        expect(await prisma.registration.findUniqueOrThrow({ where: { id: registration.id } })).toMatchObject({
          status: 'ACTIVE',
          cancelledAt: null,
          cancelledById: null,
        });
        expect((await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).registeredCount).toBe(
          before.registeredCount,
        );
        expect(await traces()).toEqual({ audit: 0, events: 0 });
      });

      it('confirmar el pago lo deja pendiente', async () => {
        const { tournament, category } = await makeTournamentWithCategory();
        const [player] = await enrollPlayers(tournament.id, category.id, 1);
        const registration = await prisma.registration.findFirstOrThrow({ where: { playerId: player!.id } });
        const { token } = await admin();

        await withDatabaseFault(fault, async () => {
          await request(app)
            .patch(`/api/v1/torneos/${tournament.id}/inscripciones/${registration.id}/pago`)
            .set(...bearer(token))
            .expect(500);
        });

        expect(await prisma.registration.findUniqueOrThrow({ where: { id: registration.id } })).toMatchObject({
          paymentStatus: 'PENDING',
          paymentConfirmedById: null,
        });
        expect(await traces()).toEqual({ audit: 0, events: 0 });
      });
    });

    describe('rondas', () => {
      it('generar una ronda no deja ronda, mesas ni partidas', async () => {
        const { tournament, category } = await makeTournamentWithCategory({ status: 'IN_PROGRESS' });
        await enrollPlayers(tournament.id, category.id, 6);
        const { token } = await admin();

        await withDatabaseFault(fault, async () => {
          await request(app)
            .post(`/api/v1/torneos/${tournament.id}/rondas/generar`)
            .set(...bearer(token))
            .send({})
            .expect(500);
        });

        expect(await prisma.round.count()).toBe(0);
        expect(await prisma.pairing.count()).toBe(0);
        expect(await prisma.game.count()).toBe(0);
        expect(await traces()).toEqual({ audit: 0, events: 0 });
        // Pasada la falla, la generación completa se hace sin tropezar con restos de la anterior
        await request(app)
          .post(`/api/v1/torneos/${tournament.id}/rondas/generar`)
          .set(...bearer(token))
          .send({})
          .expect(201);
      });

      it('crear una ronda a mano no la deja registrada', async () => {
        const { tournament } = await makeTournamentWithCategory();
        const { token } = await admin();

        await withDatabaseFault(fault, async () => {
          await request(app)
            .post('/api/v1/rondas')
            .set(...bearer(token))
            .send({ tournamentId: tournament.id, number: 1 })
            .expect(500);
        });

        expect(await prisma.round.count()).toBe(0);
        expect(await traces()).toEqual({ audit: 0, events: 0 });
      });
    });
  });
});
