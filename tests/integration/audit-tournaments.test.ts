import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';

const app = createApp();
const MISSING = '0190aaaa-0000-7000-8000-000000000099';

const valid = {
  name: 'Torneo Estatal de Primavera',
  startDate: '2026-12-05',
  endDate: '2026-12-06',
  venue: 'Casa de la Cultura',
  city: 'Los Mochis',
  roundsPlanned: 7,
  maxPlayers: 80,
  timeControl: '25+5',
};

describe('bitácora y eventos de torneos y categorías (RF25, RN-18, AC-10, AC-15)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const create = (token: string, body: object = valid) =>
    request(app).post('/api/v1/torneos').set(...bearer(token)).send(body);
  const patch = (token: string, id: string, body: object) =>
    request(app).patch(`/api/v1/torneos/${id}`).set(...bearer(token)).send(body);
  const remove = (token: string, id: string) => request(app).delete(`/api/v1/torneos/${id}`).set(...bearer(token));
  const link = (token: string, id: string, categoryId: string) =>
    request(app).put(`/api/v1/torneos/${id}/categorias/${categoryId}`).set(...bearer(token));
  const unlink = (token: string, id: string, categoryId: string) =>
    request(app).delete(`/api/v1/torneos/${id}/categorias/${categoryId}`).set(...bearer(token));
  const rows = (action?: string) =>
    prisma.auditLog.findMany({ where: { entityType: 'tournament', ...(action ? { action: action as 'CREATE' } : {}) }, orderBy: { createdAt: 'asc' } });
  const events = (type: string) => prisma.domainEvent.findMany({ where: { type }, orderBy: { occurredAt: 'asc' } });
  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');

  describe('torneos', () => {
    it('[RF25] el alta deja una fila CREATE con actor, después, petición e IP, y un evento', async () => {
      const { token, user } = await admin();

      const res = await create(token).expect(201);

      const [row, ...rest] = await rows();
      expect(rest).toHaveLength(0);
      expect(row).toMatchObject({
        action: 'CREATE',
        actorId: user.id,
        entityId: res.body.id,
        before: null,
        after: { id: res.body.id, name: valid.name, status: 'REGISTRATION_OPEN', createdById: user.id },
      });
      expect(row!.requestId).toBeTruthy();
      expect(row!.ipAddress).toBeTruthy();
      const [event] = await events('tournament.updated');
      expect(event).toMatchObject({ aggregateId: res.body.id, payload: { tournamentId: res.body.id, action: 'CREATE' } });
    });

    it('[RF25] la edición deja antes y después', async () => {
      const { token } = await admin();
      const { body } = await create(token).expect(201);

      await patch(token, body.id, { name: 'Nuevo nombre', maxPlayers: 60 }).expect(200);

      const [update] = await rows('UPDATE');
      expect(update).toMatchObject({
        entityId: body.id,
        before: { name: valid.name, maxPlayers: 80 },
        after: { name: 'Nuevo nombre', maxPlayers: 60 },
      });
      expect(await events('tournament.updated')).toHaveLength(2);
    });

    it('[RF25] la baja deja DELETE_LOGICAL y la baja repetida no duplica bitácora ni evento', async () => {
      const { token } = await admin();
      const { body } = await create(token).expect(201);

      await remove(token, body.id).expect(200);
      await remove(token, body.id).expect(200);

      const [deleted, ...rest] = await rows('DELETE_LOGICAL');
      expect(rest).toHaveLength(0);
      expect(deleted).toMatchObject({ before: { isActive: true }, after: { isActive: false } });
      expect(await events('tournament.updated')).toHaveLength(2);
    });

    it('los rechazos (400, 404, 409) no dejan fila ni evento', async () => {
      const { token } = await admin();
      const { body } = await create(token).expect(201);
      const baseline = { audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() };

      await create(token, { ...valid, name: '' }).expect(400);
      await patch(token, body.id, { endDate: '2020-01-01' }).expect(400);
      await patch(token, MISSING, { name: 'Nombre válido' }).expect(404);
      await prisma.tournament.update({ where: { id: body.id }, data: { registeredCount: 10, registrationCounter: 10 } });
      await patch(token, body.id, { maxPlayers: 5 }).expect(409);
      await prisma.tournament.update({ where: { id: body.id }, data: { status: 'IN_PROGRESS' } });
      await remove(token, body.id).expect(409);
      await patch(token, body.id, { name: 'Nombre en juego' }).expect(200);
      await prisma.tournament.update({ where: { id: body.id }, data: { status: 'FINISHED' } });
      await patch(token, body.id, { name: 'Nombre final' }).expect(409);

      // Solo la edición válida (200) dejó rastro
      expect(await prisma.auditLog.count()).toBe(baseline.audit + 1);
      expect(await prisma.domainEvent.count()).toBe(baseline.events + 1);
    });
  });

  describe('categorías del torneo', () => {
    async function setup() {
      const session = await admin();
      const { body: tournament } = await create(session.token).expect(201);
      const category = await prisma.category.create({ data: { name: 'Absoluta' } });
      const other = await prisma.category.create({ data: { name: 'Sub-12' } });
      return { ...session, tournament, category, other };
    }
    const structureEvents = () => events('tournament.structure_changed');

    it('[RF25] vincular y desvincular dejan una fila cada uno con la lista de categorías', async () => {
      const { token, tournament, category, other } = await setup();

      await link(token, tournament.id, category.id).expect(200);
      await link(token, tournament.id, other.id).expect(200);
      await unlink(token, tournament.id, category.id).expect(200);

      const updates = await rows('UPDATE');
      expect(updates.map((row) => row.after)).toEqual([
        { tournamentId: tournament.id, categoryIds: [category.id] },
        { tournamentId: tournament.id, categoryIds: [category.id, other.id].sort() },
        { tournamentId: tournament.id, categoryIds: [other.id] },
      ]);
      expect(updates[2]!.before).toEqual({ tournamentId: tournament.id, categoryIds: [category.id, other.id].sort() });
      expect((await structureEvents()).map((event) => (event.payload as { action: string }).action)).toEqual([
        'LINK',
        'LINK',
        'UNLINK',
      ]);
    });

    it('vincular de nuevo, desvincular lo que no estaba y los rechazos no dejan fila ni evento', async () => {
      const { token, tournament, category, other } = await setup();
      await link(token, tournament.id, category.id).expect(200);
      const baseline = { audit: await prisma.auditLog.count(), events: await structureEvents().then((e) => e.length) };

      await link(token, tournament.id, category.id).expect(200);
      await unlink(token, tournament.id, other.id).expect(200);
      await link(token, tournament.id, MISSING).expect(400);
      await link(token, MISSING, category.id).expect(404);
      await prisma.tournament.update({ where: { id: tournament.id }, data: { status: 'CANCELLED' } });
      await link(token, tournament.id, other.id).expect(409);
      await unlink(token, tournament.id, category.id).expect(409);

      expect(await prisma.auditLog.count()).toBe(baseline.audit);
      expect(await structureEvents()).toHaveLength(baseline.events);
    });
  });
});
