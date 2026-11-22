import { computeScores, type PlayedPairing } from '../swiss/scores.js';
import { DEFAULT_TIEBREAK_ORDER, evaluateCriterion, type TiebreakCriterion } from './criteria.js';
import { buildStats } from './stats.js';
import type { PlayerStats } from './types.js';

export interface StandingPlayer {
  id: string;
  folio: number;
}

export interface Standing {
  playerId: string;
  // Los empatados en puntos y desempates comparten posición (1, 2, 2, 4)
  position: number;
  points: number;
  // Valor de cada criterio al momento de aplicarse; el enfrentamiento directo solo aparece si se llegó a evaluar
  tiebreaks: Partial<Record<TiebreakCriterion, number>>;
}

// Agrupa por valor, de mayor a menor, conservando dentro de cada grupo el orden de entrada
function splitByValue(values: ReadonlyMap<string, number>): string[][] {
  const distinct = [...new Set(values.values())].sort((a, b) => b - a);
  return distinct.map((value) => [...values].filter(([, current]) => current === value).map(([id]) => id));
}

// Clasificación derivada de los resultados: puntos y, entre empatados, cada desempate en el orden dado
export function rankStandings(
  players: readonly StandingPlayer[],
  history: readonly PlayedPairing[],
  order: readonly TiebreakCriterion[] = DEFAULT_TIEBREAK_ORDER,
): Standing[] {
  const seen = new Set<string>();
  // Se ordena una sola vez por folio (y por id a igualdad): cada grupo conserva ese orden hasta el final
  const unique = players
    .filter((p) => !seen.has(p.id) && seen.add(p.id))
    .sort((a, b) => a.folio - b.folio || a.id.localeCompare(b.id));

  const scores = computeScores(history);
  const stats: Map<string, PlayerStats> = buildStats(history);
  const points = (id: string) => scores.get(id) ?? 0;

  const recorded = new Map<string, Partial<Record<TiebreakCriterion, number>>>();
  const record = (id: string, criterion: TiebreakCriterion, value: number) => {
    recorded.set(id, { ...recorded.get(id), [criterion]: value });
  };

  // Un criterio no vuelve a evaluarse tras haber separado a un grupo: el siguiente solo ve a los que siguen empatados
  const refine = (group: string[], remaining: readonly TiebreakCriterion[]): string[][] => {
    const [criterion, ...rest] = remaining;
    if (group.length <= 1 || criterion === undefined) return [group];

    const values = evaluateCriterion(criterion, group, stats, scores);
    if (values === null) return refine(group, rest);

    for (const [id, value] of values) record(id, criterion, value);
    return splitByValue(values).flatMap((bucket) => refine(bucket, rest));
  };

  const ids = unique.map((p) => p.id);
  const classes = splitByValue(new Map(ids.map((id) => [id, points(id)]))).flatMap((group) => refine(group, order));

  const standings: Standing[] = [];
  let position = 1;
  for (const group of classes) {
    for (const id of group) {
      standings.push({ playerId: id, position, points: points(id), tiebreaks: recorded.get(id) ?? {} });
    }
    position += group.length;
  }
  return standings;
}
