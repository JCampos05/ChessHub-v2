import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer, makeTournament } from '../helpers/factories.js';

const app = createApp();

let categorySeq = 0;

async function setupTournament(overrides: Parameters<typeof makeTournament>[0] = {}) {
  const tournament = await makeTournament(overrides);
  categorySeq += 1;
  const category = await prisma.category.create({ data: { name: `Categoría de bitácora ${categorySeq}` } });
  await prisma.tournamentCategory.create({ data: { tournamentId: tournament.id, categoryId: category.id } });
  return { tournament, category };
}

describe('bitácora y eventos de inscripciones y pagos (RF25, RNF03, RN-18, AC-10, AC-15)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const enroll = (token: string, tournamentId: string, playerId: string, categoryId: string) =>
    request(app)
      .post(`/api/v1/torneos/${tournamentId}/inscripciones`)
      .set(...bearer(token))
      .send({ playerId, categoryId });
  const cancel = (token: string, tournamentId: string, id: string) =>
    request(app).delete(`/api/v1/torneos/${tournamentId}/inscripciones/${id}`).set(...bearer(token));
  const pay = (token: string, tournamentId: string, id: string) =>
    request(app).patch(`/api/v1/torneos/${tournamentId}/inscripciones/${id}/pago`).set(...bearer(token));
  const audits = (action?: 'CREATE' | 'UPDATE' | 'STATE_CHANGE') =>
    prisma.auditLog.findMany({ where: { entityType: 'registration', ...(action ? { action } : {}) } });
  const events = (type: string) => prisma.domainEvent.findMany({ where: { type } });
  const totals = async () => ({ audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() });

  describe('alta y cancelación', () => {
    it('[RF25] el alta deja una fila CREATE y un evento con folio y sin datos del jugador', async () => {
      const { tournament, category } = await setupTournament();
      const player = await makePlayer();
      const { token, user } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await enroll(token, tournament.id, player.id, category.id).expect(201);

      const [row, ...rest] = await audits('CREATE');
      expect(rest).toHaveLength(0);
      expect(row).toMatchObject({
        actorId: user.id,
        entityId: res.body.id,
        before: null,
        after: { id: res.body.id, playerId: player.id, status: 'ACTIVE', paymentStatus: 'PENDING', folio: 1 },
      });
      expect(row!.requestId).toBeTruthy();
      const [event, ...others] = await events('registration.created');
      expect(others).toHaveLength(0);
      expect(event).toMatchObject({
        aggregateType: 'registration',
        aggregateId: res.body.id,
        payload: { tournamentId: tournament.id, registrationId: res.body.id, playerId: player.id, folio: 1 },
      });
    });

    it('[RF25] la cancelación deja STATE_CHANGE con el estado antes y después, y la repetida no deja nada más', async () => {
      const { tournament, category } = await setupTournament();
      const player = await makePlayer();
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const created = await enroll(token, tournament.id, player.id, category.id).expect(201);

      await cancel(token, tournament.id, created.body.id).expect(200);
      await cancel(token, tournament.id, created.body.id).expect(200);

      const [row, ...rest] = await audits('STATE_CHANGE');
      expect(rest).toHaveLength(0);
      expect(row).toMatchObject({ before: { status: 'ACTIVE' }, after: { status: 'CANCELLED' } });
      expect(await events('registration.cancelled')).toHaveLength(1);
    });

    it('un alta rechazada (cupo lleno, ya inscrito, torneo cerrado) no deja fila ni evento', async () => {
      const { tournament, category } = await setupTournament({ maxPlayers: 2 });
      const [first, second, third] = [await makePlayer(), await makePlayer(), await makePlayer()];
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      await enroll(token, tournament.id, first.id, category.id).expect(201);
      await enroll(token, tournament.id, second.id, category.id).expect(201);
      const baseline = await totals();

      await enroll(token, tournament.id, third.id, category.id).expect(409);
      await enroll(token, tournament.id, first.id, category.id).expect(409);
      await prisma.tournament.update({ where: { id: tournament.id }, data: { status: 'REGISTRATION_CLOSED' } });
      await enroll(token, tournament.id, third.id, category.id).expect(409);

      expect(await totals()).toEqual(baseline);
    });

    it('[RNF03] 20 altas simultáneas dejan 20 filas de bitácora y 20 eventos, sin pérdidas ni duplicados', async () => {
      const { tournament, category } = await setupTournament();
      const players = await Promise.all(Array.from({ length: 20 }, () => makePlayer()));
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const responses = await Promise.all(players.map((player) => enroll(token, tournament.id, player.id, category.id)));

      expect(responses.every((res) => res.status === 201)).toBe(true);
      const rows = await audits('CREATE');
      const registered = await events('registration.created');
      expect(rows).toHaveLength(20);
      expect(registered).toHaveLength(20);
      expect(new Set(rows.map((row) => row.entityId)).size).toBe(20);
      expect(new Set(registered.map((event) => event.aggregateId)).size).toBe(20);
      expect(new Set(registered.map((event) => (event.payload as { folio: number }).folio)).size).toBe(20);
    });
  });

  describe('pago', () => {
    async function enrolled() {
      const { tournament, category } = await setupTournament();
      const player = await makePlayer();
      const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const created = await enroll(admin.token, tournament.id, player.id, category.id).expect(201);
      return { tournament, admin, registrationId: created.body.id as string };
    }

    it('[RF25] confirmar el pago deja una fila con el pago antes y después y un evento de estructura', async () => {
      const { tournament, admin, registrationId } = await enrolled();

      await pay(admin.token, tournament.id, registrationId).expect(200);

      const [row, ...rest] = await audits('UPDATE');
      expect(rest).toHaveLength(0);
      expect(row).toMatchObject({
        actorId: admin.user.id,
        entityId: registrationId,
        before: { paymentStatus: 'PENDING', paymentConfirmedById: null },
        after: { paymentStatus: 'CONFIRMED', paymentConfirmedById: admin.user.id },
      });
      const [event] = await events('tournament.structure_changed');
      expect(event).toMatchObject({
        aggregateId: tournament.id,
        payload: { entityType: 'registration', entityId: registrationId, action: 'PAYMENT_CONFIRMED' },
      });
    });

    it('confirmar dos veces y confirmar una cancelada (409) no dejan fila ni evento', async () => {
      const { tournament, admin, registrationId } = await enrolled();
      await pay(admin.token, tournament.id, registrationId).expect(200);
      const baseline = await totals();

      await pay(admin.token, tournament.id, registrationId).expect(409);
      await cancel(admin.token, tournament.id, registrationId).expect(200);
      const afterCancel = await totals();
      await pay(admin.token, tournament.id, registrationId).expect(409);

      expect(afterCancel.audit).toBe(baseline.audit + 1);
      expect(await totals()).toEqual(afterCancel);
    });
  });
});
