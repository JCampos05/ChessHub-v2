import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { tournamentRepository } from '../../src/modules/tournaments/tournament.repository.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';

const app = createApp();

describe('errores de servicio de torneos (RF25, M-5)', () => {
  beforeEach(resetDb);
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');
  const traces = async () => ({ audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() });

  describe('edición', () => {
    it('la restricción de cupo de la base se traduce a 409 CAPACITY_BELOW_REGISTERED', async () => {
      const tournament = await makeTournament();
      const { token } = await admin();
      vi.spyOn(tournamentRepository, 'update').mockRejectedValueOnce(
        new Error('violates check constraint "tournaments_registered_count_cap_chk"'),
      );

      const res = await request(app)
        .patch(`/api/v1/torneos/${tournament.id}`)
        .set(...bearer(token))
        .send({ name: 'Nombre que no debe quedar' })
        .expect(409);

      expect(res.body.code).toBe('CAPACITY_BELOW_REGISTERED');
      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });

    it('cualquier otro error al guardar se propaga como 500 y no deja rastro', async () => {
      const tournament = await makeTournament();
      const { token } = await admin();
      vi.spyOn(tournamentRepository, 'update').mockRejectedValueOnce(new Error('disco lleno'));

      await request(app)
        .patch(`/api/v1/torneos/${tournament.id}`)
        .set(...bearer(token))
        .send({ name: 'Nombre que no debe quedar' })
        .expect(500);

      expect(await traces()).toEqual({ audit: 0, events: 0 });
      expect((await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } })).name).not.toBe(
        'Nombre que no debe quedar',
      );
    });
  });

  describe('vínculo de categorías', () => {
    it('una categoría que desaparece justo al vincular responde 400 REFERENCE_NOT_FOUND', async () => {
      const tournament = await makeTournament();
      const category = await prisma.category.create({ data: { name: 'Categoría fugaz' } });
      const { token } = await admin();
      vi.spyOn(tournamentRepository, 'createLink').mockRejectedValueOnce(
        Object.assign(new Error('fk'), { code: 'P2003' }),
      );

      const res = await request(app)
        .put(`/api/v1/torneos/${tournament.id}/categorias/${category.id}`)
        .set(...bearer(token))
        .expect(400);

      expect(res.body.code).toBe('REFERENCE_NOT_FOUND');
      expect(await prisma.tournamentCategory.count()).toBe(0);
      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });

    it('otro error al vincular se propaga como 500', async () => {
      const tournament = await makeTournament();
      const category = await prisma.category.create({ data: { name: 'Categoría con falla' } });
      const { token } = await admin();
      vi.spyOn(tournamentRepository, 'createLink').mockRejectedValueOnce(new Error('fallo'));

      await request(app)
        .put(`/api/v1/torneos/${tournament.id}/categorias/${category.id}`)
        .set(...bearer(token))
        .expect(500);

      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });
  });
});
