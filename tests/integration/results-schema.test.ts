import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from '../helpers/db.js';

// Restricciones de base de datos de resultados, eventos, bitácora y resumen
describe('esquema de resultados, eventos y bitácora (RF24, RF25, RN-18)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  let seq = 0;
  const makePlayer = () => {
    seq += 1;
    return prisma.player.create({
      data: { fullName: `Jugador ${seq}`, normalizedName: `jugador ${seq}`, nameKey: `jugador ${seq}` },
    });
  };

  async function makeGame() {
    const tournament = await prisma.tournament.create({
      data: { name: 'Abierto de prueba', startDate: new Date('2026-12-01'), endDate: new Date('2026-12-02') },
    });
    await prisma.round.create({ data: { tournamentId: tournament.id, number: 1, status: 'IN_PROGRESS' } });
    const [white, black] = [await makePlayer(), await makePlayer()];
    const game = await prisma.game.create({
      data: { tournamentId: tournament.id, roundNumber: 1, whitePlayerId: white.id, blackPlayerId: black.id },
    });
    return { tournament, game };
  }

  const makeUser = () => {
    seq += 1;
    return prisma.user.create({ data: { email: `usuario${seq}@prueba.local`, passwordHash: 'no-se-usa' } });
  };

  describe('games.version', () => {
    it('[RF-RES-05] nace en 1 y rechaza 0 y negativos', async () => {
      const { game } = await makeGame();

      expect(game.version).toBe(1);
      await expect(prisma.game.update({ where: { id: game.id }, data: { version: 0 } })).rejects.toThrow();
      await expect(prisma.game.update({ where: { id: game.id }, data: { version: -1 } })).rejects.toThrow();
      await expect(prisma.game.update({ where: { id: game.id }, data: { version: 2 } })).resolves.toBeDefined();
    });
  });

  describe('game_result_history', () => {
    it('[RF-RES-05] guarda el cambio con actor, motivo y corrección', async () => {
      const { game } = await makeGame();
      const actor = await makeUser();

      const saved = await prisma.gameResultHistory.create({
        data: {
          gameId: game.id,
          previousResult: 'PENDING',
          newResult: 'WHITE_WINS',
          changedById: actor.id,
          reason: 'Captura en mesa',
          isCorrection: false,
        },
      });

      expect(saved.changedById).toBe(actor.id);
      expect(saved.createdAt).toBeInstanceOf(Date);
    });

    it('[RF-RES-05] rechaza un cambio al mismo resultado', async () => {
      const { game } = await makeGame();

      await expect(
        prisma.gameResultHistory.create({
          data: { gameId: game.id, previousResult: 'DRAW', newResult: 'DRAW', isCorrection: false },
        }),
      ).rejects.toThrow();
      expect(await prisma.gameResultHistory.count()).toBe(0);
    });

    it('[RF-RES-05] el motivo admite 500 caracteres y rechaza 501', async () => {
      const { game } = await makeGame();
      const row = (reason: string, newResult: 'WHITE_WINS' | 'BLACK_WINS') => ({
        gameId: game.id,
        previousResult: 'PENDING' as const,
        newResult,
        reason,
        isCorrection: false,
      });

      await expect(prisma.gameResultHistory.create({ data: row('x'.repeat(500), 'WHITE_WINS') })).resolves.toBeDefined();
      await expect(prisma.gameResultHistory.create({ data: row('x'.repeat(501), 'BLACK_WINS') })).rejects.toThrow();
      expect(await prisma.gameResultHistory.count()).toBe(1);
    });

    it('[RN-18] UPDATE y DELETE directos fallan y la fila queda intacta', async () => {
      const { game } = await makeGame();
      const saved = await prisma.gameResultHistory.create({
        data: { gameId: game.id, previousResult: 'PENDING', newResult: 'DRAW', isCorrection: false },
      });

      await expect(prisma.$executeRawUnsafe(`UPDATE game_result_history SET reason = 'x' WHERE id = '${saved.id}'`)).rejects.toThrow(
        /solo inserción/,
      );
      await expect(prisma.$executeRawUnsafe(`DELETE FROM game_result_history WHERE id = '${saved.id}'`)).rejects.toThrow(
        /solo inserción/,
      );

      const after = await prisma.gameResultHistory.findUniqueOrThrow({ where: { id: saved.id } });
      expect(after).toEqual(saved);
    });
  });

  describe('audit_logs', () => {
    const log = (overrides: Partial<{ action: string; actorId: string }> = {}) => ({
      action: 'CREATE',
      entityType: 'tournament',
      entityId: randomUUID(),
      after: { name: 'Abierto' },
      requestId: 'req-1',
      ipAddress: '127.0.0.1',
      ...overrides,
    });

    it.each(['CREATE', 'UPDATE', 'DELETE_LOGICAL', 'STATE_CHANGE', 'RESULT'])('[RF25] acepta la acción %s', async (action) => {
      await expect(prisma.auditLog.create({ data: log({ action }) })).resolves.toBeDefined();
    });

    it('[RF25] rechaza una acción inválida', async () => {
      await expect(prisma.auditLog.create({ data: log({ action: 'BORRAR' }) })).rejects.toThrow();
      expect(await prisma.auditLog.count()).toBe(0);
    });

    it('[RF25] el actor debe existir y el actor, antes y después son opcionales', async () => {
      await expect(prisma.auditLog.create({ data: log({ actorId: randomUUID() }) })).rejects.toThrow();
      const saved = await prisma.auditLog.create({
        data: { action: 'UPDATE', entityType: 'round', entityId: randomUUID() },
      });

      expect(saved.actorId).toBeNull();
      expect(saved.before).toBeNull();
      expect(saved.after).toBeNull();
    });

    it('[RN-18] UPDATE y DELETE directos fallan y la fila queda intacta', async () => {
      const saved = await prisma.auditLog.create({ data: log() });

      await expect(prisma.$executeRawUnsafe(`UPDATE audit_logs SET action = 'UPDATE' WHERE id = '${saved.id}'`)).rejects.toThrow(
        /solo inserción/,
      );
      await expect(prisma.$executeRawUnsafe(`DELETE FROM audit_logs WHERE id = '${saved.id}'`)).rejects.toThrow(/solo inserción/);
      await expect(prisma.$executeRawUnsafe('DELETE FROM audit_logs')).rejects.toThrow(/solo inserción/);

      const after = await prisma.auditLog.findUniqueOrThrow({ where: { id: saved.id } });
      expect(after).toEqual(saved);
    });

    it('[RN-18] las pruebas pueden vaciar la tabla con TRUNCATE', async () => {
      await prisma.auditLog.create({ data: log() });

      await resetDb();

      expect(await prisma.auditLog.count()).toBe(0);
    });
  });

  describe('domain_events', () => {
    const event = (overrides: Partial<{ attempts: number }> = {}) => ({
      type: 'tournament.updated',
      aggregateType: 'tournament',
      aggregateId: randomUUID(),
      ...overrides,
    });

    it('[RF24] nace sin procesar, con 0 intentos y payload vacío', async () => {
      const saved = await prisma.domainEvent.create({ data: event() });

      expect(saved.processedAt).toBeNull();
      expect(saved.attempts).toBe(0);
      expect(saved.payload).toEqual({});
      expect(saved.occurredAt).toBeInstanceOf(Date);
    });

    it('[RF24] rechaza intentos negativos', async () => {
      await expect(prisma.domainEvent.create({ data: event({ attempts: -1 }) })).rejects.toThrow();
      expect(await prisma.domainEvent.count()).toBe(0);
    });

    it('[RF24] existe el índice parcial de pendientes y el barrido lo usa', async () => {
      const indexes = await prisma.$queryRaw<{ indexdef: string }[]>`
        SELECT indexdef FROM pg_indexes WHERE tablename = 'domain_events' AND indexname = 'domain_events_pending_idx'`;

      expect(indexes).toHaveLength(1);
      expect(indexes[0]?.indexdef).toMatch(/WHERE \(processed_at IS NULL\)/);
    });
  });

  describe('tournament_summaries', () => {
    it('[RF26] nace con contadores en cero y se borra junto con su torneo', async () => {
      const { tournament } = await makeGame();
      const saved = await prisma.tournamentSummary.create({ data: { tournamentId: tournament.id } });

      expect(saved).toMatchObject({
        registrationsActive: 0,
        roundsGenerated: 0,
        roundsFinished: 0,
        gamesPlayed: 0,
        gamesPending: 0,
      });
      await prisma.$executeRawUnsafe(`DELETE FROM tournament_summaries WHERE tournament_id = '${tournament.id}'`);
      expect(await prisma.tournamentSummary.count()).toBe(0);
    });

    it.each([
      'registrationsActive',
      'roundsGenerated',
      'roundsFinished',
      'gamesPlayed',
      'gamesPending',
    ] as const)('[RF26] rechaza %s negativo', async (field) => {
      const { tournament } = await makeGame();

      await expect(
        prisma.tournamentSummary.create({ data: { tournamentId: tournament.id, [field]: -1 } }),
      ).rejects.toThrow();
      expect(await prisma.tournamentSummary.count()).toBe(0);
    });

    it('[RF26] exige que el torneo exista', async () => {
      await expect(prisma.tournamentSummary.create({ data: { tournamentId: randomUUID() } })).rejects.toThrow();
    });
  });
});
