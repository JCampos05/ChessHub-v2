import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer, makeTournament } from '../helpers/factories.js';

// Restricciones de base de datos de la clasificación final congelada
describe('esquema de final_standings (RF-RES-06, RN-18)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  async function makeRow(overrides: Partial<{ position: number; points: number }> = {}) {
    const tournament = await makeTournament({ status: 'FINISHED' });
    const player = await makePlayer();
    const data = { tournamentId: tournament.id, playerId: player.id, position: 1, points: 2.5, ...overrides };
    return { tournament, player, data };
  }

  it('[RF-RES-06] guarda la posición, los puntos con un decimal y los desempates', async () => {
    const { data } = await makeRow();

    const saved = await prisma.finalStanding.create({ data: { ...data, tiebreaks: { BUCHHOLZ: 6.5 } } });

    expect(saved.position).toBe(1);
    expect(saved.points.toNumber()).toBe(2.5);
    expect(saved.tiebreaks).toEqual({ BUCHHOLZ: 6.5 });
    expect(saved.createdAt).toBeInstanceOf(Date);
  });

  it('[RF-RES-06] los desempates valen {} por omisión', async () => {
    const { data } = await makeRow();

    const saved = await prisma.finalStanding.create({ data });

    expect(saved.tiebreaks).toEqual({});
  });

  it('[RF-RES-06] un jugador aparece una sola vez por torneo (clave primaria)', async () => {
    const { data } = await makeRow();
    await prisma.finalStanding.create({ data });

    await expect(prisma.finalStanding.create({ data: { ...data, position: 2 } })).rejects.toThrow();
    expect(await prisma.finalStanding.count()).toBe(1);
  });

  it('[RF-RES-06] la posición empieza en 1 y los puntos no son negativos', async () => {
    const { data } = await makeRow();

    await expect(prisma.finalStanding.create({ data: { ...data, position: 0 } })).rejects.toThrow();
    await expect(prisma.finalStanding.create({ data: { ...data, points: -0.5 } })).rejects.toThrow();
    expect(await prisma.finalStanding.count()).toBe(0);

    await expect(prisma.finalStanding.create({ data: { ...data, position: 1, points: 0 } })).resolves.toBeDefined();
  });

  it('[RF-RES-06] el torneo y el jugador deben existir', async () => {
    const { data } = await makeRow();

    await expect(prisma.finalStanding.create({ data: { ...data, tournamentId: randomUUID() } })).rejects.toThrow();
    await expect(prisma.finalStanding.create({ data: { ...data, playerId: randomUUID() } })).rejects.toThrow();
    expect(await prisma.finalStanding.count()).toBe(0);
  });

  it('[RN-18] UPDATE y DELETE directos fallan y la fila queda intacta', async () => {
    const { data } = await makeRow();
    const saved = await prisma.finalStanding.create({ data });
    const where = `tournament_id = '${saved.tournamentId}' AND player_id = '${saved.playerId}'`;

    await expect(prisma.$executeRawUnsafe(`UPDATE final_standings SET position = 5 WHERE ${where}`)).rejects.toThrow(
      /es de solo inserción/,
    );
    await expect(prisma.$executeRawUnsafe(`DELETE FROM final_standings WHERE ${where}`)).rejects.toThrow(
      /es de solo inserción/,
    );

    const after = await prisma.finalStanding.findUniqueOrThrow({
      where: { tournamentId_playerId: { tournamentId: saved.tournamentId, playerId: saved.playerId } },
    });
    expect(after).toEqual(saved);
  });

  it('[RN-18] UPDATE y DELETE por Prisma también se rechazan', async () => {
    const { data } = await makeRow();
    const key = { tournamentId_playerId: { tournamentId: data.tournamentId, playerId: data.playerId } };
    await prisma.finalStanding.create({ data });

    await expect(prisma.finalStanding.update({ where: key, data: { position: 3 } })).rejects.toThrow(/es de solo inserción/);
    await expect(prisma.finalStanding.delete({ where: key })).rejects.toThrow(/es de solo inserción/);
    expect(await prisma.finalStanding.count()).toBe(1);
  });

  it('[RN-18] un torneo o un jugador con clasificación final no se pueden borrar', async () => {
    const { data } = await makeRow();
    await prisma.finalStanding.create({ data });

    await expect(prisma.tournament.delete({ where: { id: data.tournamentId } })).rejects.toThrow();
    await expect(prisma.player.delete({ where: { id: data.playerId } })).rejects.toThrow();
  });

  it('TRUNCATE no lo bloquea el trigger: es lo que usan las pruebas para limpiar', async () => {
    const { data } = await makeRow();
    await prisma.finalStanding.create({ data });

    await resetDb();

    expect(await prisma.finalStanding.count()).toBe(0);
  });
});
