import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';

const app = createApp();

describe('GET /eventos (RF24, RNF09, AC-14)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const read = (token: string, query = '', path = 'eventos') =>
    request(app)
      .get(`/api/v1/${path}${query}`)
      .set(...bearer(token));
  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');
  const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((row) => row.id).sort();

  function seed(data: Partial<Prisma.DomainEventUncheckedCreateInput> = {}) {
    return prisma.domainEvent.create({
      data: {
        type: 'tournament.updated',
        aggregateType: 'tournament',
        aggregateId: randomUUID(),
        payload: { action: 'UPDATE' },
        ...data,
      },
    });
  }

  describe('autenticación y permisos', () => {
    it('401 sin token', async () => {
      await request(app).get('/api/v1/eventos').expect(401);
      await request(app).get('/api/v1/events').expect(401);
    });

    it('403 sin rol, con un rol sin audit:read y con ámbito de torneo', async () => {
      const tournament = await makeTournament();
      const scoped = await sessionWithRole(app);
      await grantScopedRole(scoped.user.id, 'FEDERATION_ADMIN', 'TOURNAMENT', tournament.id);

      for (const session of [
        await sessionWithRole(app),
        await sessionWithRole(app, 'PLAYER'),
        await sessionWithRole(app, 'TREASURER'),
        scoped,
      ]) {
        await read(session.token).expect(403);
      }
    });

    it('200 para SUPER_ADMIN y FEDERATION_ADMIN, también con el alias /events', async () => {
      for (const role of ['SUPER_ADMIN', 'FEDERATION_ADMIN']) {
        const { token } = await sessionWithRole(app, role);
        await read(token).expect(200);
        await read(token, '', 'events').expect(200);
      }
    });
  });

  describe('consulta', () => {
    it('lista paginada del más reciente al más antiguo con attempts y processedAt, sin el último error', async () => {
      const first = await seed({ occurredAt: new Date('2026-03-01T10:00:00Z') });
      const second = await seed({
        occurredAt: new Date('2026-03-02T10:00:00Z'),
        processedAt: new Date('2026-03-02T10:00:05Z'),
        attempts: 2,
        lastError: 'detalle interno',
      });
      const { token } = await admin();

      const res = await read(token).expect(200);

      expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 2, totalPages: 1 });
      expect(res.body.data.map((row: { id: string }) => row.id)).toEqual([second.id, first.id]);
      expect(res.body.data[0]).toEqual({
        id: second.id,
        type: 'tournament.updated',
        aggregateType: 'tournament',
        aggregateId: second.aggregateId,
        payload: { action: 'UPDATE' },
        actorId: null,
        occurredAt: '2026-03-02T10:00:00.000Z',
        processedAt: '2026-03-02T10:00:05.000Z',
        attempts: 2,
      });
      expect(res.body.data[1]).toMatchObject({ processedAt: null, attempts: 0 });
      expect(JSON.stringify(res.body)).not.toContain('detalle interno');
    });

    it('pagina con page y limit', async () => {
      for (let index = 0; index < 5; index += 1) await seed();
      const { token } = await admin();

      const res = await read(token, '?limit=2&page=3').expect(200);

      expect(res.body.meta).toEqual({ page: 3, limit: 2, total: 5, totalPages: 3 });
      expect(res.body.data).toHaveLength(1);
    });

    it('filtra por type y aggregateId, también con alias', async () => {
      const target = await seed({ type: 'registration.created', aggregateType: 'registration' });
      await seed();
      const { token } = await admin();

      const byType = await read(token, '?type=registration.created').expect(200);
      const byAlias = await read(token, `?tipo=registration.created&agregadoId=${target.aggregateId}`).expect(200);
      const byAggregate = await read(token, `?aggregateId=${target.aggregateId}`).expect(200);

      for (const res of [byType, byAlias, byAggregate]) expect(ids(res)).toEqual([target.id]);
    });

    it('filtra por processed=true y processed=false', async () => {
      const pending = await seed();
      const done = await seed({ processedAt: new Date() });
      const { token } = await admin();

      expect(ids(await read(token, '?processed=false').expect(200))).toEqual([pending.id]);
      expect(ids(await read(token, '?processed=true').expect(200))).toEqual([done.id]);
      expect(ids(await read(token, '?procesado=false').expect(200))).toEqual([pending.id]);
    });

    it('filtra por rango de fechas', async () => {
      const early = await seed({ occurredAt: new Date('2026-03-01T12:00:00Z') });
      const late = await seed({ occurredAt: new Date('2026-03-05T12:00:00Z') });
      const { token } = await admin();

      expect(ids(await read(token, '?desde=2026-03-05').expect(200))).toEqual([late.id]);
      expect(ids(await read(token, '?hasta=2026-03-01').expect(200))).toEqual([early.id]);
      expect(ids(await read(token, '?desde=2026-03-01&hasta=2026-03-05').expect(200))).toEqual([early.id, late.id].sort());
    });
  });

  describe('422 con parámetros inválidos', () => {
    it.each([
      ['page=0', '?page=0'],
      ['limit=101', '?limit=101'],
      ['tipo desconocido', '?type=otro.evento'],
      ['aggregateId mal formado', '?aggregateId=abc'],
      ['processed no booleano', '?processed=quizas'],
      ['fecha inválida', '?desde=ayer'],
      ['desde posterior a hasta', '?desde=2026-12-02&hasta=2026-12-01'],
    ])('%s', async (_name, query) => {
      const { token } = await admin();
      const res = await read(token, query).expect(422);
      expect(res.body.statusCode).toBe(422);
    });
  });
});
