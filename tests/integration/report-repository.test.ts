import { randomUUID } from 'node:crypto';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { rankStandings } from '../../src/domain/tiebreaks/standings.js';
import { reportRepository } from '../../src/modules/reporting/report.repository.js';
import { prisma, resetDb } from '../helpers/db.js';
import { GOLDEN_GAMES, GOLDEN_ORDER, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

describe('repositorio de reportes: datos de la clasificación (RF-RES-06, RN-07)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const load = (tournamentId: string) => reportRepository.loadStandingsInput(prisma, tournamentId);

  it('[RF-RES-06] la clasificación calculada desde la base coincide con la tabla dorada', async () => {
    const { tournament, ids } = await seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES });

    const { players, history } = await load(tournament.id);
    const table = rankStandings(players, history);

    expect(table.map((row) => row.playerId)).toEqual(GOLDEN_ORDER.map((key) => ids[key]));
    expect(table.map((row) => row.position)).toEqual([1, 2, 3, 4, 5, 6]);
    expect(table.map((row) => row.points)).toEqual([2.5, 2, 2, 2, 0.5, 0]);
  });

  it('[RF-RES-06] los jugadores traen su folio y su categoría', async () => {
    const { tournament, ids, categoryIds } = await seedStandings({
      players: ['a', 'b'],
      categories: { a: 'Libre', b: 'Sub-12' },
      games: [{ round: 1, white: 'a', black: 'b', result: 'DRAW' }],
    });

    const { players } = await load(tournament.id);

    expect(players).toEqual(
      expect.arrayContaining([
        { id: ids.a, folio: 1, categoryId: categoryIds.get('Libre') },
        { id: ids.b, folio: 2, categoryId: categoryIds.get('Sub-12') },
      ]),
    );
    expect(players).toHaveLength(2);
  });

  it('[RF-RES-06] el historial va por ronda y mesa, con los resultados y los pendientes', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b', 'c', 'd'],
      games: [
        { round: 2, white: 'a', black: 'c', result: 'PENDING' },
        { round: 1, white: 'a', black: 'b', result: 'WHITE_WINS' },
        { round: 1, white: 'c', black: 'd', result: 'BLACK_WINS' },
        { round: 2, white: 'b', black: 'd', result: 'DRAW' },
      ],
    });

    const { history } = await load(tournament.id);

    expect(history).toEqual([
      { roundNumber: 1, whiteId: ids.a, blackId: ids.b, result: 'WHITE_WINS' },
      { roundNumber: 1, whiteId: ids.c, blackId: ids.d, result: 'BLACK_WINS' },
      { roundNumber: 2, whiteId: ids.a, blackId: ids.c, result: 'PENDING' },
      { roundNumber: 2, whiteId: ids.b, blackId: ids.d, result: 'DRAW' },
    ]);
  });

  it('[RF-RES-06] un descanso llega con blackId nulo y resultado PENDING', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b', 'c'],
      games: [
        { round: 1, white: 'a', black: 'b', result: 'WHITE_WINS' },
        { round: 1, white: 'c', black: null },
      ],
    });

    const { history } = await load(tournament.id);

    expect(history).toContainEqual({ roundNumber: 1, whiteId: ids.c, blackId: null, result: 'PENDING' });
    // Y el descanso suma su punto en la clasificación
    const table = rankStandings((await load(tournament.id)).players, history);
    expect(table.find((row) => row.playerId === ids.c)?.points).toBe(1);
  });

  it('[RF-RES-06] una partida inactiva cuenta como pendiente y una mesa o ronda inactiva no aparece', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b', 'c', 'd', 'e', 'f'],
      games: [
        { round: 1, white: 'a', black: 'b', result: 'WHITE_WINS' },
        { round: 1, white: 'c', black: 'd', result: 'WHITE_WINS' },
        { round: 2, white: 'e', black: 'f', result: 'WHITE_WINS' },
        { round: 2, white: 'a', black: 'c', result: 'DRAW' },
      ],
    });
    await prisma.game.updateMany({
      where: { tournamentId: tournament.id, whitePlayerId: ids.a!, blackPlayerId: ids.b! },
      data: { isActive: false },
    });
    await prisma.pairing.updateMany({
      where: { tournamentId: tournament.id, whitePlayerId: ids.c!, blackPlayerId: ids.d! },
      data: { isActive: false },
    });
    await prisma.round.update({ where: { tournamentId_number: { tournamentId: tournament.id, number: 2 } }, data: { isActive: false } });

    const { history } = await load(tournament.id);

    expect(history).toEqual([{ roundNumber: 1, whiteId: ids.a, blackId: ids.b, result: 'PENDING' }]);
  });

  it('[RF-RES-06] una inscripción cancelada con partidas jugadas sigue contando; sin partidas no', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b', 'c', 'x'],
      games: [
        { round: 1, white: 'a', black: 'b', result: 'WHITE_WINS' },
        { round: 1, white: 'c', black: null },
      ],
    });
    await prisma.registration.updateMany({
      where: { tournamentId: tournament.id, playerId: { in: [ids.b!, ids.x!] } },
      data: { status: 'CANCELLED', cancelledAt: new Date() },
    });

    const { players } = await load(tournament.id);

    // b jugó (aparece); x se canceló sin jugar (no aparece); c descansó (aparece)
    expect(players.map((p) => p.id).sort()).toEqual([ids.a, ids.b, ids.c].sort());
  });

  it('[RF-RES-06] un jugador con dos inscripciones aparece una vez, con la activa', async () => {
    const { tournament, ids, categoryIds } = await seedStandings({
      players: ['a', 'b'],
      games: [{ round: 1, white: 'a', black: 'b', result: 'WHITE_WINS' }],
    });
    await prisma.registration.create({
      data: {
        tournamentId: tournament.id,
        categoryId: categoryIds.get('A')!,
        playerId: ids.a!,
        folio: 99,
        status: 'CANCELLED',
        cancelledAt: new Date(),
      },
    });

    const { players } = await load(tournament.id);

    expect(players.filter((p) => p.id === ids.a)).toEqual([{ id: ids.a, folio: 1, categoryId: categoryIds.get('A') }]);
    expect(players).toHaveLength(2);
  });

  it('[RN-07] no devuelve ningún dato de contacto, solo identificador, folio y categoría', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b'],
      games: [{ round: 1, white: 'a', black: 'b', result: 'DRAW' }],
    });
    await prisma.player.update({
      where: { id: ids.a! },
      data: { phone: '6681234567', email: 'secreto.reporte@prueba.local', nationalId: 'CURP-SECRETA-123' },
    });

    const input = await load(tournament.id);
    const serialized = JSON.stringify(input);

    expect(serialized).not.toContain('6681234567');
    expect(serialized).not.toContain('secreto.reporte@prueba.local');
    expect(serialized).not.toContain('CURP-SECRETA-123');
    for (const player of input.players) expect(Object.keys(player).sort()).toEqual(['categoryId', 'folio', 'id']);
    for (const pairing of input.history) expect(Object.keys(pairing).sort()).toEqual(['blackId', 'result', 'roundNumber', 'whiteId']);
  });

  it('funciona dentro de una transacción y da lo mismo', async () => {
    const { tournament } = await seedStandings({ players: GOLDEN_PLAYERS, games: GOLDEN_GAMES });

    const inTransaction = await prisma.$transaction((tx) => reportRepository.loadStandingsInput(tx, tournament.id));

    expect(inTransaction).toEqual(await load(tournament.id));
  });

  it('un torneo sin inscripciones ni mesas, o inexistente, devuelve listas vacías', async () => {
    const { tournament } = await seedStandings({ players: [], games: [] });

    expect(await load(tournament.id)).toEqual({ players: [], history: [] });
    expect(await load(randomUUID())).toEqual({ players: [], history: [] });
  });

  it('un jugador inscrito sin partidas aparece en la lista de jugadores', async () => {
    const { tournament, ids } = await seedStandings({
      players: ['a', 'b', 'solo'],
      games: [{ round: 1, white: 'a', black: 'b', result: 'DRAW' }],
    });

    const { players } = await load(tournament.id);

    expect(players.map((p) => p.id)).toContain(ids.solo);
  });
});
