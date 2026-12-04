import { describe, expect, it } from 'vitest';
import {
  assertLoadAllowed,
  buildLoadPlayers,
  buildLoadTournaments,
  LOAD_PLAYERS,
  LOAD_TOURNAMENTS,
} from '../../prisma/load-data.js';

const unicos = (valores: string[]) => new Set(valores).size;

describe('datos ficticios para la carga (RNF14-plan, C-52)', () => {
  const jugadores = buildLoadPlayers();
  const torneos = buildLoadTournaments();

  it('[RNF14-plan] genera el volumen declarado: 200 torneos y 5 000 jugadores', () => {
    expect(LOAD_TOURNAMENTS).toBe(200);
    expect(LOAD_PLAYERS).toBe(5_000);
    expect(torneos).toHaveLength(200);
    expect(jugadores).toHaveLength(5_000);
  });

  it('[RNF14-plan] es determinista, de modo que repetir la carga no duplica', () => {
    expect(buildLoadPlayers(50)).toEqual(jugadores.slice(0, 50));
    expect(buildLoadTournaments(50)).toEqual(torneos.slice(0, 50));
  });

  it('[RNF14-plan] no repite identificadores, claves de nombre ni nombres de torneo', () => {
    expect(unicos([...jugadores, ...torneos].map((fila) => fila.id))).toBe(5_200);
    expect(unicos(jugadores.map((jugador) => jugador.nameKey))).toBe(5_000);
    expect(unicos(torneos.map((torneo) => torneo.name))).toBe(200);
  });

  it('[C-52] usa nombres evidentemente ficticios y ningún dato de contacto ni identificador oficial', () => {
    for (const jugador of jugadores) {
      expect(jugador.fullName).toMatch(/^Jugador de Carga \d{5}$/);
      expect(jugador).not.toHaveProperty('email');
      expect(jugador).not.toHaveProperty('phone');
      expect(jugador).not.toHaveProperty('fideId');
      expect(jugador).not.toHaveProperty('nationalId');
    }
    for (const torneo of torneos) expect(torneo.name).toMatch(/^Torneo de Carga \d{3}$/);
  });

  it('[RNF14-plan] hay torneos en convocatoria, ratings válidos y fechas coherentes', () => {
    expect(torneos.filter((torneo) => torneo.status === 'REGISTRATION_OPEN')).toHaveLength(50);
    expect(jugadores.filter((jugador) => jugador.ratingElo >= 1000).length).toBeGreaterThan(1_000);
    expect(jugadores.every((jugador) => jugador.ratingElo >= 800 && jugador.ratingElo < 3000)).toBe(true);
    expect(torneos.every((torneo) => torneo.endDate >= torneo.startDate)).toBe(true);
  });

  it('[C-52] se niega a cargar en producción', () => {
    expect(() => assertLoadAllowed('production')).toThrow(/production/);
    expect(() => assertLoadAllowed('development')).not.toThrow();
    expect(() => assertLoadAllowed(undefined)).not.toThrow();
  });
});
