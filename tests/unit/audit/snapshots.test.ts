import { describe, expect, it } from 'vitest';
import {
  categoryLinkSnapshot,
  gameSnapshot,
  pairingSnapshot,
  registrationSnapshot,
  roundSnapshot,
  tournamentSnapshot,
} from '../../../src/domain/audit/snapshots.js';

const ID = '0190aaaa-0000-7000-8000-000000000001';
const DATE = new Date('2026-11-20T10:00:00.000Z');

// Campos que jamás deben llegar a la bitácora
const FORBIDDEN = ['phone', 'email', 'birthDate', 'passwordHash', 'password', 'refreshTokenHash', 'token', 'pgn'];

const sensitive = {
  phone: '6671234567',
  email: 'persona@correo.mx',
  birthDate: new Date('2012-03-04'),
  passwordHash: '$2b$12$hash',
  password: 'secreta',
  refreshTokenHash: 'abc',
  token: 'jwt',
};

const tournamentRow = {
  ...sensitive,
  id: ID,
  name: 'Abierto',
  description: null,
  venue: 'Club',
  city: 'Culiacán',
  startDate: DATE,
  endDate: DATE,
  roundsPlanned: 5,
  maxPlayers: 40,
  timeControl: '90+30',
  ratingSystem: 'FIDE',
  ratingPace: 'STANDARD',
  ratingStateCode: null,
  status: 'REGISTRATION_OPEN',
  registeredCount: 3,
  isActive: true,
  createdById: ID,
  registrationCounter: 9,
  updatedAt: DATE,
};

describe('snapshots de la bitácora (RF25, C-15, C-17)', () => {
  it('[RF25] el torneo conserva solo los campos de la lista y fecha en ISO', () => {
    const snapshot = tournamentSnapshot(tournamentRow);

    expect(snapshot['name']).toBe('Abierto');
    expect(snapshot['startDate']).toBe('2026-11-20T10:00:00.000Z');
    expect(snapshot).not.toHaveProperty('registrationCounter');
    expect(snapshot).not.toHaveProperty('updatedAt');
  });

  it('[RF25] un campo ausente queda en null y la salida es serializable', () => {
    const snapshot = tournamentSnapshot({ id: ID });

    expect(snapshot['name']).toBeNull();
    expect(JSON.parse(JSON.stringify(snapshot))).toEqual(snapshot);
  });

  it('[RF25] la inscripción, la ronda y la mesa conservan sus campos', () => {
    const registration = registrationSnapshot({ ...sensitive, id: ID, folio: 4, status: 'ACTIVE', cancelledAt: DATE });
    const round = roundSnapshot({ ...sensitive, id: ID, number: 2, status: 'IN_PROGRESS', startedAt: DATE });
    const pairing = pairingSnapshot({ ...sensitive, id: ID, board: 1, whitePlayerId: ID, blackPlayerId: null });

    expect(registration).toMatchObject({ folio: 4, status: 'ACTIVE', cancelledAt: '2026-11-20T10:00:00.000Z' });
    expect(round).toMatchObject({ number: 2, status: 'IN_PROGRESS' });
    expect(pairing).toMatchObject({ board: 1, blackPlayerId: null });
  });

  it('[RF25] la partida anota si tiene PGN pero no lo copia', () => {
    const withPgn = gameSnapshot({ id: ID, result: 'DRAW', version: 2, pgn: '1. e4 e5' });
    const without = gameSnapshot({ id: ID, result: 'PENDING', pgn: '' });
    const absent = gameSnapshot({ id: ID });

    expect(withPgn).toMatchObject({ result: 'DRAW', version: 2, hasPgn: true });
    expect(withPgn).not.toHaveProperty('pgn');
    expect(without['hasPgn']).toBe(false);
    expect(absent['hasPgn']).toBe(false);
  });

  it('[RF25] las categorías vinculadas salen ordenadas y sin alterar la lista original', () => {
    const ids = ['b', 'a', 'c'];

    expect(categoryLinkSnapshot(ID, ids)).toEqual({ tournamentId: ID, categoryIds: ['a', 'b', 'c'] });
    expect(ids).toEqual(['b', 'a', 'c']);
  });

  it('[C-15, C-17] ninguna clave prohibida aparece en la salida serializada de ningún snapshot', () => {
    const outputs = [
      tournamentSnapshot(tournamentRow),
      registrationSnapshot({ ...sensitive, id: ID }),
      roundSnapshot({ ...sensitive, id: ID }),
      pairingSnapshot({ ...sensitive, id: ID }),
      gameSnapshot({ ...sensitive, id: ID, pgn: '1. e4' }),
      categoryLinkSnapshot(ID, ['x']),
    ].map((snapshot) => JSON.stringify(snapshot));

    for (const json of outputs) {
      for (const key of FORBIDDEN) expect(json).not.toContain(`"${key}"`);
      for (const value of ['6671234567', 'persona@correo.mx', '$2b$12$hash', 'secreta']) {
        expect(json).not.toContain(value);
      }
    }
  });
});
