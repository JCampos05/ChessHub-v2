import { randomUUID } from 'node:crypto';
import { monitorEventLoopDelay, performance } from 'node:perf_hooks';
import { setTimeout as sleep } from 'node:timers/promises';
import request from 'supertest';
import { afterAll, afterEach, beforeEach, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import type { StandingsReportInput } from '../../src/domain/reports/standings-report.js';
import type { GameOutcome, PlayedPairing } from '../../src/domain/swiss/scores.js';
import { logger } from '../../src/lib/logger.js';
import { createReportCompute, createReportPool } from '../../src/modules/reporting/report.compute.js';
import { runInline } from '../../src/modules/reporting/report.tasks.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makeTournament } from '../helpers/factories.js';
import { STANDINGS_SAMPLE } from '../helpers/report-samples.js';

const app = createApp();

// Multiplicadores coprimos con el número de jugadores (que es 2^a · 5^b): cada ronda es otro reparto de mesas
const STRIDES = [3, 7, 11, 13, 17, 19, 23];
const RESULTS: GameOutcome[] = ['WHITE_WINS', 'BLACK_WINS', 'DRAW'];

// Torneo sintético: muchos jugadores, varias rondas y resultados variados para que casi no haya empates
function syntheticStandings(players: number, rounds: number): StandingsReportInput {
  const ids = Array.from({ length: players }, (_, index) => `jugador-${index}`);
  const history: PlayedPairing[] = [];
  for (let round = 1; round <= rounds; round += 1) {
    const stride = STRIDES[(round - 1) % STRIDES.length]!;
    for (let board = 0; board < players / 2; board += 1) {
      const white = ids[(2 * board * stride) % players]!;
      const black = ids[((2 * board + 1) * stride) % players]!;
      history.push({ roundNumber: round, whiteId: white, blackId: black, result: RESULTS[(board + round) % RESULTS.length]! });
    }
  }
  return { players: ids.map((id, index) => ({ id, folio: index + 1, categoryId: null })), history };
}

// Mayor retraso del ciclo de eventos (ms) mientras corre el trabajo
async function maxLoopDelay(work: () => Promise<unknown> | unknown): Promise<number> {
  const histogram = monitorEventLoopDelay({ resolution: 5 });
  histogram.enable();
  try {
    // El primer disparo del temporizador solo fija su referencia: sin esta espera, un bloqueo síncrono inmediato no se registra
    await sleep(30);
    await work();
    // Deja que el temporizador del histograma registre el último bloqueo
    await sleep(30);
  } finally {
    histogram.disable();
  }
  return histogram.max / 1e6;
}

// Sube el tamaño hasta que el cálculo en línea tarde lo suficiente para que la medición sea concluyente
function calibrate(): { input: StandingsReportInput; inlineMs: number } {
  const TARGET_MS = 700;
  const MAX_PLAYERS = 64_000;
  for (let players = 2000; ; players *= 2) {
    const input = syntheticStandings(players, 7);
    const started = performance.now();
    runInline('standings', input);
    const inlineMs = performance.now() - started;
    if (inlineMs >= TARGET_MS || players * 2 > MAX_PLAYERS) return { input, inlineMs };
  }
}

describe('el cálculo pesado no bloquea el ciclo de eventos (RNF02 del plan, RF27)', () => {
  const closers: Array<() => Promise<void>> = [];
  afterEach(async () => {
    vi.restoreAllMocks();
    for (const close of closers.splice(0)) await close();
  });

  it('con el pool el retraso máximo queda por debajo de la mitad del cálculo; en línea lo supera', async () => {
    const { input, inlineMs } = calibrate();
    // Sin una carga que de verdad bloquee, la comparación no probaría nada
    expect(inlineMs, 'la carga sintética es demasiado ligera para esta máquina').toBeGreaterThan(250);
    const limit = inlineMs / 2;

    const threaded = createReportCompute({ inlineMaxRows: 0, createPool: () => createReportPool({ size: 1, timeoutMs: 120_000 }) });
    closers.push(threaded.close);
    // El hilo se crea y carga sus módulos antes de medir
    await threaded.compute('standings', STANDINGS_SAMPLE);

    let inlineRows: unknown;
    let threadedRows: unknown;
    const inlineDelay = await maxLoopDelay(() => {
      inlineRows = runInline('standings', input);
    });
    const threadedDelay = await maxLoopDelay(async () => {
      threadedRows = await threaded.compute('standings', input);
    });

    expect(threadedDelay, `con el pool: ${threadedDelay.toFixed(0)} ms, límite ${limit.toFixed(0)} ms`).toBeLessThan(limit);
    expect(inlineDelay, `en línea: ${inlineDelay.toFixed(0)} ms, límite ${limit.toFixed(0)} ms`).toBeGreaterThan(limit);
    expect(threadedRows).toEqual(inlineRows);
  }, 180_000);

  describe('petición real sobre un torneo grande', () => {
    beforeEach(resetDb);
    afterAll(async () => {
      await prisma.$disconnect();
    });

    const BATCH = 1000;
    const batches = <T>(rows: T[]): T[][] => Array.from({ length: Math.ceil(rows.length / BATCH) }, (_, i) => rows.slice(i * BATCH, (i + 1) * BATCH));

    // Torneo finalizado sin copia de su clasificación (se deriva en cada lectura), cargado por lotes con createMany
    async function bigTournament(players: number, rounds: number) {
      const tournament = await makeTournament({ status: 'FINISHED' });
      const category = await prisma.category.create({ data: { name: `Grande · ${tournament.id}` } });
      await prisma.tournamentCategory.create({ data: { tournamentId: tournament.id, categoryId: category.id } });

      const input = syntheticStandings(players, rounds);
      const playerIds = input.players.map(() => randomUUID());
      const idOf = new Map(input.players.map((player, index) => [player.id, playerIds[index]!]));

      for (const batch of batches(playerIds)) {
        await prisma.player.createMany({
          data: batch.map((id) => ({ id, fullName: `Grande ${id}`, normalizedName: `grande ${id}`, nameKey: `grande ${id}` })),
        });
      }
      for (const batch of batches(playerIds.map((playerId, index) => ({ playerId, folio: index + 1 })))) {
        await prisma.registration.createMany({
          data: batch.map(({ playerId, folio }) => ({ tournamentId: tournament.id, categoryId: category.id, playerId, folio })),
        });
      }
      await prisma.round.createMany({
        data: Array.from({ length: rounds }, (_, index) => ({ tournamentId: tournament.id, number: index + 1, status: 'FINISHED' as const })),
      });

      const boards = new Map<number, number>();
      const pairings = input.history.map((pairing) => {
        const board = (boards.get(pairing.roundNumber) ?? 0) + 1;
        boards.set(pairing.roundNumber, board);
        return { id: randomUUID(), pairing, board };
      });
      for (const batch of batches(pairings)) {
        await prisma.pairing.createMany({
          data: batch.map(({ id, pairing, board }) => ({
            id,
            tournamentId: tournament.id,
            roundNumber: pairing.roundNumber,
            board,
            whitePlayerId: idOf.get(pairing.whiteId)!,
            blackPlayerId: idOf.get(pairing.blackId!)!,
          })),
        });
      }
      for (const batch of batches(pairings)) {
        await prisma.game.createMany({
          data: batch.map(({ id, pairing }) => ({
            tournamentId: tournament.id,
            roundNumber: pairing.roundNumber,
            pairingId: id,
            whitePlayerId: idOf.get(pairing.whiteId)!,
            blackPlayerId: idOf.get(pairing.blackId!)!,
            result: pairing.result,
          })),
        });
      }
      await prisma.tournament.update({ where: { id: tournament.id }, data: { registeredCount: players, registrationCounter: players } });
      return tournament;
    }

    it('mientras se calcula una clasificación grande, /health responde dentro de su presupuesto', async () => {
      // 4000 = 2^5 · 5^3: coprimo con los saltos de syntheticStandings, así cada ronda reparte todas las mesas
      const tournament = await bigTournament(4000, 5);
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
      const debug = vi.spyOn(logger, 'debug');
      const url = `/api/v1/reportes/clasificacion?torneoId=${tournament.id}`;
      // Primera lectura: abre conexiones y crea el hilo para que la medición no incluya el arranque en frío
      await request(app).get(url).set(...bearer(token)).expect(200);
      await request(app).get('/api/v1/health').expect(200);
      debug.mockClear();

      let healthMs = 0;
      const loopDelay = await maxLoopDelay(async () => {
        const slow = request(app).get(url).set(...bearer(token)).expect(200).then((res) => res);
        await sleep(20);
        const started = performance.now();
        await request(app).get('/api/v1/health').expect(200);
        healthMs = performance.now() - started;
        const res = await slow;
        expect(res.body.data.length).toBeGreaterThan(0);
        expect(res.body.meta).toMatchObject({ total: 4000 });
      });

      // La carga es de verdad grande: se calculó en un hilo y no en línea
      expect(debug).toHaveBeenCalledWith(expect.objectContaining({ task: 'standings' }), 'Reporte calculado en hilo');
      expect(healthMs, `/health tardó ${healthMs.toFixed(0)} ms`).toBeLessThan(1000);
      expect(loopDelay, `retraso del ciclo de eventos: ${loopDelay.toFixed(0)} ms`).toBeLessThan(1000);
    }, 180_000);
  });
});
