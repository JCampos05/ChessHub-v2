// Tipos compartidos por las reglas puras de los reportes
import type { Standing } from '../tiebreaks/standings.js';

// Jugador que participa en una clasificación; la categoría sale de su inscripción
export interface ReportPlayer {
  id: string;
  folio: number;
  categoryId: string | null;
}

// Fila de clasificación: la posición es general o, si se pidió una categoría, la de esa categoría
export interface StandingRow extends Standing {
  categoryId: string | null;
}
