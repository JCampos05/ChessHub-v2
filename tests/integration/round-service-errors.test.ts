import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { roundRepository } from '../../src/modules/rounds/round.repository.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeRound, makeTournament } from '../helpers/factories.js';

const app = createApp();

const prismaError = (code: string) => Object.assign(new Error(`Prisma ${code}`), { code });

// Reemplaza el resultado de la lectura número `call` de la ronda: simula que otra petición cambió algo entre la
// comprobación previa y la lectura con el torneo bloqueado. Las demás llamadas son las reales
function replaceFindById(call: number, replacement: (row: Awaited<ReturnType<typeof roundRepository.findById>>) => unknown) {
  const real = roundRepository.findById.bind(roundRepository);
  let seen = 0;
  // El repositorio devuelve el cliente de Prisma (una promesa con métodos extra); el doble solo necesita ser esperable
  const double = async (id: string, db?: Parameters<typeof real>[1]) => {
    seen += 1;
    const row = await real(id, db);
    return seen === call ? replacement(row) : row;
  };
  vi.spyOn(roundRepository, 'findById').mockImplementation(double as unknown as typeof roundRepository.findById);
}

describe('errores de servicio de rondas (RF25, M-5)', () => {
  beforeEach(resetDb);
  afterEach(() => {
    vi.restoreAllMocks();
  });
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');
  const traces = async () => ({ audit: await prisma.auditLog.count(), events: await prisma.domainEvent.count() });

  describe('alta', () => {
    it('una colisión de unicidad que llega de la base responde 409 ROUND_DUPLICATE y no deja rastro', async () => {
      const tournament = await makeTournament();
      const { token } = await admin();
      vi.spyOn(roundRepository, 'create').mockRejectedValueOnce(prismaError('P2002'));

      const res = await request(app)
        .post('/api/v1/rondas')
        .set(...bearer(token))
        .send({ tournamentId: tournament.id, number: 1 })
        .expect(409);

      expect(res.body.code).toBe('ROUND_DUPLICATE');
      expect(await prisma.round.count()).toBe(0);
      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });

    it('una referencia inexistente que detecta la base responde 400 REFERENCE_NOT_FOUND', async () => {
      const tournament = await makeTournament();
      const { token } = await admin();
      vi.spyOn(roundRepository, 'create').mockRejectedValueOnce(prismaError('P2003'));

      const res = await request(app)
        .post('/api/v1/rondas')
        .set(...bearer(token))
        .send({ tournamentId: tournament.id, number: 1 })
        .expect(400);

      expect(res.body.code).toBe('REFERENCE_NOT_FOUND');
    });

    it('cualquier otro error de la base responde 500 y no deja rastro', async () => {
      const tournament = await makeTournament();
      const { token } = await admin();
      vi.spyOn(roundRepository, 'create').mockRejectedValueOnce(new Error('disco lleno'));

      await request(app)
        .post('/api/v1/rondas')
        .set(...bearer(token))
        .send({ tournamentId: tournament.id, number: 1 })
        .expect(500);

      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });
  });

  describe('edición', () => {
    it('enviar el mismo número que ya tiene no se toma como duplicado', async () => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 3);
      const { token } = await admin();

      const res = await request(app)
        .patch(`/api/v1/rondas/${round.id}`)
        .set(...bearer(token))
        .send({ number: 3 })
        .expect(200);

      expect(res.body.number).toBe(3);
    });

    it('una colisión de unicidad al guardar responde 409 ROUND_DUPLICATE', async () => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 1);
      const { token } = await admin();
      vi.spyOn(roundRepository, 'update').mockRejectedValueOnce(prismaError('P2002'));

      const res = await request(app)
        .patch(`/api/v1/rondas/${round.id}`)
        .set(...bearer(token))
        .send({ number: 2 })
        .expect(409);

      expect(res.body.code).toBe('ROUND_DUPLICATE');
      expect((await prisma.round.findUniqueOrThrow({ where: { id: round.id } })).number).toBe(1);
      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });

    it('otro error al guardar se propaga como 500', async () => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 1);
      const { token } = await admin();
      vi.spyOn(roundRepository, 'update').mockRejectedValueOnce(new Error('fallo'));

      await request(app)
        .patch(`/api/v1/rondas/${round.id}`)
        .set(...bearer(token))
        .send({ number: 2 })
        .expect(500);
    });

    it('si la ronda desaparece entre la comprobación y el bloqueo del torneo, responde 404', async () => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 1);
      const { token } = await admin();
      // Lecturas: 1 la autorización, 2 el servicio, 3 la lectura con el torneo bloqueado
      replaceFindById(3, () => null);

      await request(app)
        .patch(`/api/v1/rondas/${round.id}`)
        .set(...bearer(token))
        .send({ number: 2 })
        .expect(404);

      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });
  });

  describe('baja', () => {
    it('si la ronda desaparece entre la comprobación y el bloqueo del torneo, responde 404', async () => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 1);
      const { token } = await admin();
      replaceFindById(3, () => null);

      await request(app).delete(`/api/v1/rondas/${round.id}`).set(...bearer(token)).expect(404);

      expect(await prisma.round.findUniqueOrThrow({ where: { id: round.id } })).toMatchObject({ isActive: true });
    });

    it('si otra petición la dio de baja mientras se esperaba el candado, responde 200 sin otra fila de bitácora', async () => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 1);
      const { token } = await admin();
      replaceFindById(3, (row) => row && { ...row, isActive: false });

      const res = await request(app).delete(`/api/v1/rondas/${round.id}`).set(...bearer(token)).expect(200);

      expect(res.body.isActive).toBe(false);
      expect(await traces()).toEqual({ audit: 0, events: 0 });
    });
  });
});
