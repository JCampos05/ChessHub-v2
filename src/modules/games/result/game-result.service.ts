import { gameSnapshot, roundSnapshot } from '../../../domain/audit/snapshots.js';
import { scopeFilter } from '../../../domain/permissions/can.js';
import { decideResult, isRoundComplete } from '../../../domain/results/result.js';
import type { Prisma } from '../../../generated/prisma/client.js';
import { runTracked } from '../../../lib/unit-of-work.js';
import { conflict, notFound } from '../../../shared/errors.js';
import { paginate } from '../../../shared/pagination.js';
import { permissionService } from '../../auth/permission.service.js';
import { roundProgressRepository } from '../../rounds/round-progress.repository.js';
import { toGameDto, type GameDto } from '../game.dto.js';
import { toResultChangeDto } from './game-result.dto.js';
import { FROZEN_STATUSES, gameResultRepository as repo } from './game-result.repository.js';
import type { PendingGamesQuery, RecordResultInput, ResultHistoryQuery } from './game-result.schemas.js';

const FROZEN = new Set<string>(FROZEN_STATUSES);

const rejection = {
  ROUND_NOT_IN_PROGRESS: () =>
    conflict('ROUND_NOT_IN_PROGRESS', 'La ronda no está en curso: no se pueden registrar ni corregir resultados'),
  VERSION_CONFLICT: () =>
    conflict('VERSION_CONFLICT', 'La partida cambió desde que la consultaste. Vuelve a cargarla e inténtalo de nuevo'),
} as const;

async function requireGame(id: string) {
  const game = await repo.findGame(id);
  if (!game?.isActive) throw notFound('La partida no existe');
  return game;
}

export const gameResultService = {
  // Registra o corrige el resultado con el torneo bloqueado: la decisión, el cambio, el historial, la bitácora,
  // el evento y el posible cierre de la ronda se confirman juntos o no se confirma nada
  async record(gameId: string, input: RecordResultInput, actorId: string): Promise<GameDto> {
    const located = await requireGame(gameId);

    return runTracked({ lockTournamentId: located.tournamentId, actorId }, async ({ tx, audit, emit }) => {
      const game = await repo.findGameIn(tx, gameId);
      if (!game?.isActive) throw notFound('La partida no existe');
      const [round, tournament] = [
        await repo.findRoundIn(tx, game.tournamentId, game.roundNumber),
        await repo.findTournamentIn(tx, game.tournamentId),
      ];
      if (!round?.isActive || !tournament?.isActive) throw notFound('La partida no existe');

      const decision = decideResult({
        current: game.result,
        incoming: input.result,
        version: game.version,
        expectedVersion: input.version,
        roundStatus: round.status,
        tournamentFrozen: FROZEN.has(tournament.status),
      });
      if (decision.kind === 'REJECT') throw rejection[decision.code]();
      if (decision.kind === 'NOOP') return toGameDto(game);

      const playedAt = game.playedAt ?? new Date();
      const changed = await repo.applyResult(tx, { id: game.id, version: game.version, result: input.result, playedAt });
      if (changed === 0) throw rejection.VERSION_CONFLICT();

      const updated = await repo.findGameIn(tx, game.id);
      if (!updated) throw notFound('La partida no existe');

      await repo.createHistory(tx, {
        gameId: game.id,
        previousResult: game.result,
        newResult: input.result,
        changedById: actorId,
        reason: input.reason ?? null,
        isCorrection: decision.isCorrection,
      });
      await audit({
        action: 'RESULT',
        entityType: 'game',
        entityId: game.id,
        before: { result: game.result, version: game.version },
        after: {
          result: updated.result,
          version: updated.version,
          isCorrection: decision.isCorrection,
          reason: input.reason ?? null,
        },
      });

      // Si ya no queda ninguna mesa sin resultado, la ronda termina; el estado del torneo no cambia
      const roundFinished = isRoundComplete({
        pairingsWithBlack: await roundProgressRepository.countPairingsWithBlack(tx, game.tournamentId, game.roundNumber),
        pendingGames: await roundProgressRepository.countPendingGames(tx, game.tournamentId, game.roundNumber),
      });
      if (roundFinished) {
        const finished = await repo.finishRound(tx, round.id);
        await audit({
          action: 'STATE_CHANGE',
          entityType: 'round',
          entityId: round.id,
          before: roundSnapshot(round),
          after: roundSnapshot(finished),
        });
      }

      await emit({
        type: 'game.result_recorded',
        aggregateId: game.id,
        data: {
          tournamentId: game.tournamentId,
          roundId: round.id,
          gameId: game.id,
          previousResult: game.result,
          result: input.result,
          isCorrection: decision.isCorrection,
          roundFinished,
        },
      });

      return toGameDto(updated);
    });
  },

  async history(gameId: string, query: ResultHistoryQuery) {
    await requireGame(gameId);
    const { rows, total } = await repo.listHistory(gameId, query.page, query.limit);
    return paginate(rows.map(toResultChangeDto), query.page, query.limit, total);
  },

  // Partidas pendientes de rondas en curso dentro del ámbito del usuario
  async listPending(query: PendingGamesQuery, userId: string) {
    const scope = scopeFilter(await permissionService.assignmentsOf(userId), 'game:manage', userId);
    if (!scope.all && scope.tournamentIds.length === 0 && scope.ownerId === null) {
      return paginate([], query.page, query.limit, 0);
    }

    const scoped: Prisma.RoundWhereInput = scope.all
      ? {}
      : {
          OR: [
            ...(scope.tournamentIds.length > 0 ? [{ tournamentId: { in: scope.tournamentIds } }] : []),
            ...(scope.ownerId === null ? [] : [{ tournament: { createdById: scope.ownerId } }]),
          ],
        };

    const where: Prisma.GameWhereInput = {
      isActive: true,
      result: 'PENDING',
      ...(query.tournamentId === undefined ? {} : { tournamentId: query.tournamentId }),
      round: {
        isActive: true,
        status: 'IN_PROGRESS',
        tournament: { isActive: true, status: { notIn: [...FROZEN_STATUSES] } },
        ...scoped,
      },
    };

    const { rows, total } = await repo.listPending(where, query.page, query.limit);
    return paginate(rows.map(toGameDto), query.page, query.limit, total);
  },
};
