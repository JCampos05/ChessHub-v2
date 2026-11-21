export interface GameResultChangeDto {
  id: string;
  gameId: string;
  previousResult: string;
  newResult: string;
  changedById: string | null;
  reason: string | null;
  isCorrection: boolean;
  createdAt: Date;
}

export function toResultChangeDto(row: GameResultChangeDto): GameResultChangeDto {
  return {
    id: row.id,
    gameId: row.gameId,
    previousResult: row.previousResult,
    newResult: row.newResult,
    changedById: row.changedById,
    reason: row.reason,
    isCorrection: row.isCorrection,
    createdAt: row.createdAt,
  };
}
