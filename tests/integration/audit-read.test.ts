import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { Prisma } from '../../src/generated/prisma/client.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';

const app = createApp();

describe('GET /audit-logs (RF25, RNF09, AC-19)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const read = (token: string, query = '') =>
    request(app)
      .get(`/api/v1/audit-logs${query}`)
      .set(...bearer(token));
  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');

  async function seed(count: number, overrides: Partial<Prisma.AuditLogUncheckedCreateInput> = {}) {
    const rows = [];
    for (let index = 0; index < count; index += 1) {
      rows.push(
        await prisma.auditLog.create({
          data: {
            action: 'UPDATE',
            entityType: 'tournament',
            entityId: randomUUID(),
            before: { name: 'Antes' },
            after: { name: 'Después' },
            requestId: `req-${index}`,
            ipAddress: '127.0.0.1',
            ...overrides,
          },
        }),
      );
    }
    return rows;
  }

  describe('autenticación y permisos', () => {
    it('401 sin token', async () => {
      await request(app).get('/api/v1/audit-logs').expect(401);
    });

    it('403 sin rol, con un rol sin audit:read y con ámbito de torneo', async () => {
      const tournament = await makeTournament();
      const scoped = await sessionWithRole(app);
      await grantScopedRole(scoped.user.id, 'FEDERATION_ADMIN', 'TOURNAMENT', tournament.id);

      for (const session of [
        await sessionWithRole(app),
        await sessionWithRole(app, 'PLAYER'),
        await sessionWithRole(app, 'ARBITER'),
        await sessionWithRole(app, 'ORGANIZER'),
        scoped,
      ]) {
        await read(session.token).expect(403);
      }
    });

    it('200 para SUPER_ADMIN y FEDERATION_ADMIN federativos', async () => {
      for (const role of ['SUPER_ADMIN', 'FEDERATION_ADMIN']) {
        const { token } = await sessionWithRole(app, role);
        await read(token).expect(200);
      }
    });
  });

  describe('consulta', () => {
    it('lista paginada del más reciente al más antiguo con before, after, requestId e IP', async () => {
      const [oldest, middle, newest] = await seed(3);
      const { token } = await admin();

      const res = await read(token).expect(200);

      expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 3, totalPages: 1 });
      expect(res.body.data.map((row: { id: string }) => row.id)).toEqual([newest!.id, middle!.id, oldest!.id]);
      expect(res.body.data[0]).toEqual({
        id: newest!.id,
        actorId: null,
        action: 'UPDATE',
        entityType: 'tournament',
        entityId: newest!.entityId,
        before: { name: 'Antes' },
        after: { name: 'Después' },
        requestId: 'req-2',
        ipAddress: '127.0.0.1',
        createdAt: newest!.createdAt.toISOString(),
      });
    });

    it('pagina con page y limit', async () => {
      await seed(5);
      const { token } = await admin();

      const res = await read(token, '?limit=2&page=3').expect(200);

      expect(res.body.meta).toEqual({ page: 3, limit: 2, total: 5, totalPages: 3 });
      expect(res.body.data).toHaveLength(1);
    });

    it('filtra por entidad, entidadId, actorId y acción, también con sus alias', async () => {
      const { user, token } = await admin();
      const [target] = await seed(1, { entityType: 'round', action: 'CREATE', actorId: user.id });
      await seed(2);

      const english = await read(token, `?entityType=round&entityId=${target!.entityId}&actorId=${user.id}&action=CREATE`).expect(200);
      const spanish = await read(token, `?entidad=round&entidadId=${target!.entityId}&accion=create`).expect(200);
      const byActor = await read(token, `?actorId=${user.id}`).expect(200);

      for (const res of [english, spanish, byActor]) {
        expect(res.body.data.map((row: { id: string }) => row.id)).toEqual([target!.id]);
      }
      expect((await read(token, '?accion=UPDATE').expect(200)).body.meta.total).toBe(2);
    });

    it('filtra por rango de fechas con día completo o fecha y hora', async () => {
      const [old] = await seed(1, { createdAt: new Date('2026-01-10T12:00:00Z') });
      const [late] = await seed(1, { createdAt: new Date('2026-01-10T23:30:00Z') });
      const [other] = await seed(1, { createdAt: new Date('2026-01-11T00:00:00Z') });
      const { token } = await admin();
      const ids = (res: { body: { data: { id: string }[] } }) => res.body.data.map((row) => row.id).sort();

      // Una fecha sin hora abarca el día completo en UTC
      const day = await read(token, '?desde=2026-01-10&hasta=2026-01-10').expect(200);
      const instant = await read(token, '?desde=2026-01-10T13:00:00Z&hasta=2026-01-10T23:59:59Z').expect(200);
      const from = await read(token, '?desde=2026-01-11').expect(200);
      const until = await read(token, '?hasta=2026-01-10').expect(200);

      expect(ids(day)).toEqual([old!.id, late!.id].sort());
      expect(ids(instant)).toEqual([late!.id]);
      expect(ids(from)).toEqual([other!.id]);
      expect(ids(until)).toEqual([old!.id, late!.id].sort());
    });

    it('un rango vacío devuelve lista vacía con 200', async () => {
      const { token } = await admin();
      const res = await read(token).expect(200);
      expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } });
    });
  });

  describe('422 con parámetros inválidos', () => {
    it.each([
      ['page=0', '?page=0'],
      ['limit=0', '?limit=0'],
      ['limit=101', '?limit=101'],
      ['entidad desconocida', '?entidad=otra'],
      ['acción desconocida', '?accion=BORRAR'],
      ['entidadId mal formado', '?entidadId=abc'],
      ['actorId mal formado', '?actorId=abc'],
      ['fecha inválida', '?desde=ayer'],
      ['día inexistente', '?hasta=2026-02-31'],
      ['desde posterior a hasta', '?desde=2026-12-02&hasta=2026-12-01'],
    ])('%s', async (_name, query) => {
      const { token } = await admin();
      const res = await read(token, query).expect(422);
      expect(res.body.statusCode).toBe(422);
    });
  });
});
