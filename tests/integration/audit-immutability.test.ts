import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

const IMMUTABLE = /es de solo inserción/;

describe('inmutabilidad de la bitácora y del historial de resultados (RF25, RNF09, RN-18, AC-17)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Una bitácora y un historial con filas reales, producidas por una operación de la aplicación
  async function withHistory() {
    const { games } = await setupRound({ tables: 2 });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    await request(app)
      .put(`/api/v1/partidas/${games[0]!.id}/resultado`)
      .set(...bearer(token))
      .send({ result: '1-0' })
      .expect(200);
    const [audit, history] = [await prisma.auditLog.findFirstOrThrow(), await prisma.gameResultHistory.findFirstOrThrow()];
    return { token, audit, history };
  }

  describe('desde la aplicación: no existe ninguna ruta que edite o borre', () => {
    it.each([['POST'], ['PUT'], ['PATCH'], ['DELETE']] as const)(
      '%s sobre /audit-logs y /audit-logs/:id responde 404 y no cambia nada',
      async (method) => {
        const { token, audit } = await withHistory();
        const before = await prisma.auditLog.findMany({ orderBy: { id: 'asc' } });
        const call = (path: string) => {
          const verb = method.toLowerCase() as 'post' | 'put' | 'patch' | 'delete';
          return request(app)[verb](path).set(...bearer(token)).send({ action: 'UPDATE', after: { hecho: 'falso' } });
        };

        await call('/api/v1/audit-logs').expect(404);
        await call(`/api/v1/audit-logs/${audit.id}`).expect(404);

        expect(await prisma.auditLog.findMany({ orderBy: { id: 'asc' } })).toEqual(before);
      },
    );

    it('sin sesión las mismas peticiones responden 401', async () => {
      const { audit } = await withHistory();

      await request(app).delete(`/api/v1/audit-logs/${audit.id}`).expect(401);
      await request(app).patch(`/api/v1/audit-logs/${audit.id}`).send({}).expect(401);
    });

    it('el historial de resultados tampoco se edita ni se borra por la API', async () => {
      const { token, history } = await withHistory();
      const path = `/api/v1/partidas/${history.gameId}/historial-resultados`;

      await request(app).delete(path).set(...bearer(token)).expect(404);
      await request(app).patch(`${path}/${history.id}`).set(...bearer(token)).send({ reason: 'x' }).expect(404);

      expect(await prisma.gameResultHistory.findUniqueOrThrow({ where: { id: history.id } })).toEqual(history);
    });
  });

  describe('directo en la base: PostgreSQL lo rechaza y la fila queda intacta (AC-17)', () => {
    it('UPDATE sobre audit_logs, con SQL y con Prisma', async () => {
      const { audit } = await withHistory();

      await expect(prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'CREATE' WHERE id = '${audit.id}'`)).rejects.toThrow(
        IMMUTABLE,
      );
      await expect(prisma.$executeRawUnsafe(`UPDATE audit_logs SET "after" = '{}'::jsonb`)).rejects.toThrow(IMMUTABLE);
      await expect(prisma.auditLog.update({ where: { id: audit.id }, data: { entityType: 'round' } })).rejects.toThrow(IMMUTABLE);
      await expect(prisma.auditLog.updateMany({ data: { actorId: null } })).rejects.toThrow(IMMUTABLE);

      expect(await prisma.auditLog.findUniqueOrThrow({ where: { id: audit.id } })).toEqual(audit);
    });

    it('DELETE sobre audit_logs, con SQL y con Prisma', async () => {
      const { audit } = await withHistory();
      const total = await prisma.auditLog.count();

      await expect(prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE id = '${audit.id}'`)).rejects.toThrow(IMMUTABLE);
      await expect(prisma.$executeRawUnsafe('DELETE FROM audit_logs')).rejects.toThrow(IMMUTABLE);
      await expect(prisma.auditLog.delete({ where: { id: audit.id } })).rejects.toThrow(IMMUTABLE);
      await expect(prisma.auditLog.deleteMany()).rejects.toThrow(IMMUTABLE);

      expect(await prisma.auditLog.count()).toBe(total);
      expect(await prisma.auditLog.findUniqueOrThrow({ where: { id: audit.id } })).toEqual(audit);
    });

    it('UPDATE y DELETE sobre game_result_history', async () => {
      const { history } = await withHistory();

      await expect(
        prisma.$executeRawUnsafe(`UPDATE game_result_history SET reason = 'cambiado' WHERE id = '${history.id}'`),
      ).rejects.toThrow(IMMUTABLE);
      await expect(prisma.gameResultHistory.update({ where: { id: history.id }, data: { reason: 'cambiado' } })).rejects.toThrow(
        IMMUTABLE,
      );
      await expect(prisma.$executeRawUnsafe(`DELETE FROM game_result_history WHERE id = '${history.id}'`)).rejects.toThrow(
        IMMUTABLE,
      );
      await expect(prisma.gameResultHistory.deleteMany()).rejects.toThrow(IMMUTABLE);

      expect(await prisma.gameResultHistory.findUniqueOrThrow({ where: { id: history.id } })).toEqual(history);
    });

    it('la inserción sigue permitida: la bitácora solo crece', async () => {
      const { audit } = await withHistory();
      const total = await prisma.auditLog.count();

      await prisma.auditLog.create({ data: { action: 'UPDATE', entityType: 'round', entityId: audit.entityId } });

      expect(await prisma.auditLog.count()).toBe(total + 1);
    });
  });
});
