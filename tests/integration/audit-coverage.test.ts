import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer, makeRound, makeTournament } from '../helpers/factories.js';
import { enrollPlayers, makeTournamentWithCategory } from '../helpers/registrations.js';
import { setupRound } from '../helpers/results.js';

const app = createApp();

type Admin = Awaited<ReturnType<typeof sessionWithRole>>;

// Lo que cada operación del mapa debe dejar: una fila de bitácora y un evento
interface Expected {
  audit: { action: string; entityType: string; entityId: string };
  event: { type: string; aggregateType: string; aggregateId: string };
  check?: (row: { before: unknown; after: unknown }, payload: Record<string, unknown>) => void;
}

// prepare arma el escenario con Prisma (sin dejar rastro de auditoría propio salvo que lo necesite) y devuelve
// la operación a medir: solo lo que ocurre dentro de ella se compara contra el mapa
type Operation = () => Promise<Expected>;
type Case = [name: string, prepare: (admin: Admin) => Promise<Operation>];

const api = (admin: Admin) => ({
  post: (path: string, body: object = {}) => request(app).post(`/api/v1${path}`).set(...bearer(admin.token)).send(body),
  put: (path: string) => request(app).put(`/api/v1${path}`).set(...bearer(admin.token)),
  patch: (path: string, body: object = {}) => request(app).patch(`/api/v1${path}`).set(...bearer(admin.token)).send(body),
  del: (path: string) => request(app).delete(`/api/v1${path}`).set(...bearer(admin.token)),
});

const STRUCTURE = 'tournament.structure_changed';
const newTournament = {
  name: 'Torneo del mapa de auditoría',
  startDate: '2026-12-05',
  endDate: '2026-12-06',
  venue: 'Casa de la Cultura',
  city: 'Los Mochis',
  roundsPlanned: 7,
  maxPlayers: 80,
  timeControl: '25+5',
};

// Cada ruta de cambio de estado, desde un estado de partida en el que la transición es válida
const stateCase = (
  label: string,
  path: string,
  body: object,
  to: string,
  from: () => Promise<string>,
): Case => [
  `cambio de estado por ${label}`,
  async (admin) => {
    const tournamentId = await from();
    return async () => {
      await api(admin).patch(`/torneos/${tournamentId}${path}`, body).expect(200);
      return {
        audit: { action: 'STATE_CHANGE', entityType: 'tournament', entityId: tournamentId },
        event: { type: 'tournament.state_changed', aggregateType: 'tournament', aggregateId: tournamentId },
        check: (row, payload) => {
          expect(row.after).toMatchObject({ status: to });
          expect(payload).toMatchObject({ to });
        },
      };
    };
  },
];

async function enrolledTournament(status: 'REGISTRATION_OPEN' | 'REGISTRATION_CLOSED' | 'IN_PROGRESS', players = 0) {
  const { tournament, category } = await makeTournamentWithCategory({ status });
  const enrolled = players > 0 ? await enrollPlayers(tournament.id, category.id, players) : [];
  return { tournament, category, enrolled };
}

async function roundWithPlayers() {
  const tournament = await makeTournament();
  await makeRound(tournament.id, 1);
  const [white, black] = [await makePlayer(), await makePlayer()];
  return { tournament, white, black };
}

const CASES: Case[] = [
  // — Torneos —
  [
    'alta de torneo',
    async (admin) => async () => {
      const res = await api(admin).post('/torneos', newTournament).expect(201);
      return {
        audit: { action: 'CREATE', entityType: 'tournament', entityId: res.body.id },
        event: { type: 'tournament.updated', aggregateType: 'tournament', aggregateId: res.body.id },
      };
    },
  ],
  [
    'edición de torneo',
    async (admin) => {
      const tournament = await makeTournament();
      return async () => {
        await api(admin).patch(`/torneos/${tournament.id}`, { name: 'Nombre editado del mapa' }).expect(200);
        return {
          audit: { action: 'UPDATE', entityType: 'tournament', entityId: tournament.id },
          event: { type: 'tournament.updated', aggregateType: 'tournament', aggregateId: tournament.id },
          check: (row) => expect(row.after).toMatchObject({ name: 'Nombre editado del mapa' }),
        };
      };
    },
  ],
  [
    'baja de torneo',
    async (admin) => {
      const tournament = await makeTournament();
      return async () => {
        await api(admin).del(`/torneos/${tournament.id}`).expect(200);
        return {
          audit: { action: 'DELETE_LOGICAL', entityType: 'tournament', entityId: tournament.id },
          event: { type: 'tournament.updated', aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],
  [
    'vincular una categoría',
    async (admin) => {
      const tournament = await makeTournament();
      const category = await prisma.category.create({ data: { name: 'Vínculo del mapa' } });
      return async () => {
        await api(admin).put(`/torneos/${tournament.id}/categorias/${category.id}`).expect(200);
        return {
          audit: { action: 'UPDATE', entityType: 'tournament', entityId: tournament.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
          check: (row, payload) => {
            expect(row.after).toEqual({ tournamentId: tournament.id, categoryIds: [category.id] });
            expect(payload).toMatchObject({ action: 'LINK' });
          },
        };
      };
    },
  ],
  [
    'desvincular una categoría',
    async (admin) => {
      const { tournament, category } = await makeTournamentWithCategory();
      return async () => {
        await api(admin).del(`/torneos/${tournament.id}/categorias/${category.id}`).expect(200);
        return {
          audit: { action: 'UPDATE', entityType: 'tournament', entityId: tournament.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
          check: (row, payload) => {
            expect(row.before).toEqual({ tournamentId: tournament.id, categoryIds: [category.id] });
            expect(row.after).toEqual({ tournamentId: tournament.id, categoryIds: [] });
            expect(payload).toMatchObject({ action: 'UNLINK' });
          },
        };
      };
    },
  ],

  // — Las siete rutas de cambio de estado —
  stateCase('/estado', '/estado', { estado: 'REGISTRATION_CLOSED' }, 'REGISTRATION_CLOSED', async () => (await enrolledTournament('REGISTRATION_OPEN')).tournament.id),
  stateCase('/convocatoria', '/convocatoria', {}, 'REGISTRATION_OPEN', async () => (await enrolledTournament('REGISTRATION_CLOSED')).tournament.id),
  stateCase('/inscripciones_cerradas', '/inscripciones_cerradas', {}, 'REGISTRATION_CLOSED', async () => (await enrolledTournament('REGISTRATION_OPEN')).tournament.id),
  stateCase('/en_juego', '/en_juego', {}, 'IN_PROGRESS', async () => (await enrolledTournament('REGISTRATION_CLOSED', 2)).tournament.id),
  stateCase(
    '/ronda_en_curso',
    '/ronda_en_curso',
    {},
    'ROUND_IN_PROGRESS',
    async () => (await setupRound({ tournamentStatus: 'IN_PROGRESS', roundStatus: 'PENDING' })).tournament.id,
  ),
  stateCase(
    '/finalizado',
    '/finalizado',
    {},
    'FINISHED',
    async () =>
      (await setupRound({ tournamentStatus: 'IN_PROGRESS', roundStatus: 'FINISHED', tournament: { roundsPlanned: 1 } })).tournament.id,
  ),
  stateCase('/cancelado', '/cancelado', { motivo: 'Cancelado en la prueba' }, 'CANCELLED', async () => (await enrolledTournament('REGISTRATION_OPEN')).tournament.id),

  // — Inscripciones —
  [
    'alta de inscripción',
    async (admin) => {
      const { tournament, category } = await enrolledTournament('REGISTRATION_OPEN');
      const player = await makePlayer();
      return async () => {
        const res = await api(admin)
          .post(`/torneos/${tournament.id}/inscripciones`, { playerId: player.id, categoryId: category.id })
          .expect(201);
        return {
          audit: { action: 'CREATE', entityType: 'registration', entityId: res.body.id },
          event: { type: 'registration.created', aggregateType: 'registration', aggregateId: res.body.id },
        };
      };
    },
  ],
  [
    'cancelación de inscripción',
    async (admin) => {
      const { tournament, enrolled } = await enrolledTournament('REGISTRATION_OPEN', 1);
      const registration = await prisma.registration.findFirstOrThrow({ where: { playerId: enrolled[0]!.id } });
      return async () => {
        await api(admin).del(`/torneos/${tournament.id}/inscripciones/${registration.id}`).expect(200);
        return {
          audit: { action: 'STATE_CHANGE', entityType: 'registration', entityId: registration.id },
          event: { type: 'registration.cancelled', aggregateType: 'registration', aggregateId: registration.id },
          check: (row) => {
            expect(row.before).toMatchObject({ status: 'ACTIVE' });
            expect(row.after).toMatchObject({ status: 'CANCELLED' });
          },
        };
      };
    },
  ],
  [
    'confirmación de pago',
    async (admin) => {
      const { tournament, enrolled } = await enrolledTournament('REGISTRATION_OPEN', 1);
      const registration = await prisma.registration.findFirstOrThrow({ where: { playerId: enrolled[0]!.id } });
      return async () => {
        await api(admin).patch(`/torneos/${tournament.id}/inscripciones/${registration.id}/pago`).expect(200);
        return {
          audit: { action: 'UPDATE', entityType: 'registration', entityId: registration.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
          check: (_row, payload) => expect(payload).toMatchObject({ action: 'PAYMENT_CONFIRMED' }),
        };
      };
    },
  ],

  // — Rondas —
  [
    'generación automática de ronda',
    async (admin) => {
      const { tournament } = await enrolledTournament('IN_PROGRESS', 4);
      return async () => {
        const res = await api(admin).post(`/torneos/${tournament.id}/rondas/generar`).expect(201);
        return {
          audit: { action: 'CREATE', entityType: 'round', entityId: res.body.id },
          event: { type: 'round.generated', aggregateType: 'round', aggregateId: res.body.id },
          check: (row) => expect(row.after).toMatchObject({ pairingCount: 2 }),
        };
      };
    },
  ],
  [
    'alta manual de ronda',
    async (admin) => {
      const tournament = await makeTournament();
      return async () => {
        const res = await api(admin).post('/rondas', { tournamentId: tournament.id, number: 1 }).expect(201);
        return {
          audit: { action: 'CREATE', entityType: 'round', entityId: res.body.id },
          event: { type: 'round.generated', aggregateType: 'round', aggregateId: res.body.id },
          check: (_row, payload) => expect(payload).toMatchObject({ origin: 'MANUAL' }),
        };
      };
    },
  ],
  [
    'edición manual de ronda',
    async (admin) => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 1);
      return async () => {
        await api(admin).patch(`/rondas/${round.id}`, { number: 2 }).expect(200);
        return {
          audit: { action: 'UPDATE', entityType: 'round', entityId: round.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],
  [
    'baja manual de ronda',
    async (admin) => {
      const tournament = await makeTournament();
      const round = await makeRound(tournament.id, 1);
      return async () => {
        await api(admin).del(`/rondas/${round.id}`).expect(200);
        return {
          audit: { action: 'DELETE_LOGICAL', entityType: 'round', entityId: round.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],

  // — Emparejamientos manuales —
  [
    'alta de emparejamiento',
    async (admin) => {
      const { tournament, white, black } = await roundWithPlayers();
      return async () => {
        const res = await api(admin)
          .post('/emparejamientos', {
            tournamentId: tournament.id,
            roundNumber: 1,
            board: 1,
            whitePlayerId: white.id,
            blackPlayerId: black.id,
          })
          .expect(201);
        return {
          audit: { action: 'CREATE', entityType: 'pairing', entityId: res.body.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],
  [
    'edición de emparejamiento',
    async (admin) => {
      const { tournament, white, black } = await roundWithPlayers();
      const pairing = await prisma.pairing.create({
        data: { tournamentId: tournament.id, roundNumber: 1, board: 1, whitePlayerId: white.id, blackPlayerId: black.id },
      });
      return async () => {
        await api(admin).patch(`/emparejamientos/${pairing.id}`, { board: 3 }).expect(200);
        return {
          audit: { action: 'UPDATE', entityType: 'pairing', entityId: pairing.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
          check: (row) => expect(row.after).toMatchObject({ board: 3 }),
        };
      };
    },
  ],
  [
    'baja de emparejamiento',
    async (admin) => {
      const { tournament, white, black } = await roundWithPlayers();
      const pairing = await prisma.pairing.create({
        data: { tournamentId: tournament.id, roundNumber: 1, board: 1, whitePlayerId: white.id, blackPlayerId: black.id },
      });
      return async () => {
        await api(admin).del(`/emparejamientos/${pairing.id}`).expect(200);
        return {
          audit: { action: 'DELETE_LOGICAL', entityType: 'pairing', entityId: pairing.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],

  // — Partidas del CRUD —
  [
    'alta de partida',
    async (admin) => {
      const { tournament, white, black } = await roundWithPlayers();
      return async () => {
        const res = await api(admin)
          .post('/partidas', { tournamentId: tournament.id, roundNumber: 1, whitePlayerId: white.id, blackPlayerId: black.id })
          .expect(201);
        return {
          audit: { action: 'CREATE', entityType: 'game', entityId: res.body.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],
  [
    'edición de partida',
    async (admin) => {
      const { tournament, games } = await setupRound({ roundStatus: 'PENDING', tournamentStatus: 'REGISTRATION_OPEN' });
      return async () => {
        await api(admin).patch(`/partidas/${games[0]!.id}`, { pgn: '1. e4 e5' }).expect(200);
        return {
          audit: { action: 'UPDATE', entityType: 'game', entityId: games[0]!.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],
  [
    'baja de partida',
    async (admin) => {
      const { tournament, games } = await setupRound({ roundStatus: 'PENDING', tournamentStatus: 'REGISTRATION_OPEN' });
      return async () => {
        await api(admin).del(`/partidas/${games[0]!.id}`).expect(200);
        return {
          audit: { action: 'DELETE_LOGICAL', entityType: 'game', entityId: games[0]!.id },
          event: { type: STRUCTURE, aggregateType: 'tournament', aggregateId: tournament.id },
        };
      };
    },
  ],

  // — Resultados —
  [
    'registrar un resultado',
    async (admin) => {
      const { games } = await setupRound({ tables: 2 });
      return async () => {
        await api(admin).patch(`/partidas/${games[0]!.id}/resultado`, { result: '1-0' }).expect(200);
        return {
          audit: { action: 'RESULT', entityType: 'game', entityId: games[0]!.id },
          event: { type: 'game.result_recorded', aggregateType: 'game', aggregateId: games[0]!.id },
          check: (row, payload) => {
            expect(row.before).toMatchObject({ result: 'PENDING', version: 1 });
            expect(row.after).toMatchObject({ result: 'WHITE_WINS', version: 2, isCorrection: false });
            expect(payload).toMatchObject({ result: 'WHITE_WINS', roundFinished: false });
          },
        };
      };
    },
  ],
  [
    'corregir un resultado',
    async (admin) => {
      const { games } = await setupRound({ tables: 2 });
      await api(admin).patch(`/partidas/${games[0]!.id}/resultado`, { result: '1-0' }).expect(200);
      return async () => {
        await api(admin).patch(`/partidas/${games[0]!.id}/resultado`, { result: '0-1', reason: 'Captura equivocada' }).expect(200);
        return {
          audit: { action: 'RESULT', entityType: 'game', entityId: games[0]!.id },
          event: { type: 'game.result_recorded', aggregateType: 'game', aggregateId: games[0]!.id },
          check: (row, payload) => {
            expect(row.after).toMatchObject({ result: 'BLACK_WINS', isCorrection: true, reason: 'Captura equivocada' });
            expect(payload).toMatchObject({ previousResult: 'WHITE_WINS', isCorrection: true });
          },
        };
      };
    },
  ],
  [
    'cierre de ronda por el último resultado',
    async (admin) => {
      const { games, round } = await setupRound({ tables: 1 });
      return async () => {
        await api(admin).patch(`/partidas/${games[0]!.id}/resultado`, { result: '1/2-1/2' }).expect(200);
        return {
          audit: { action: 'STATE_CHANGE', entityType: 'round', entityId: round.id },
          event: { type: 'game.result_recorded', aggregateType: 'game', aggregateId: games[0]!.id },
          check: (row, payload) => {
            expect(row.before).toMatchObject({ status: 'IN_PROGRESS' });
            expect(row.after).toMatchObject({ status: 'FINISHED' });
            expect(payload).toMatchObject({ roundFinished: true });
          },
        };
      };
    },
  ],
  [
    'cierre de ronda al volver el torneo a «en juego»',
    async (admin) => {
      const { tournament, games, round } = await setupRound({ tournamentStatus: 'ROUND_IN_PROGRESS', tables: 1 });
      await prisma.game.update({ where: { id: games[0]!.id }, data: { result: 'WHITE_WINS' } });
      return async () => {
        await api(admin).patch(`/torneos/${tournament.id}/estado`, { estado: 'IN_PROGRESS' }).expect(200);
        return {
          audit: { action: 'STATE_CHANGE', entityType: 'tournament', entityId: tournament.id },
          event: { type: 'tournament.state_changed', aggregateType: 'tournament', aggregateId: tournament.id },
          check: (row, payload) => {
            expect(row.after).toMatchObject({ status: 'IN_PROGRESS', closedRoundId: round.id });
            expect(payload).toMatchObject({ closedRoundId: round.id });
          },
        };
      };
    },
  ],
];

describe('cobertura de bitácora y eventos del mapa completo (RF24, RF25, RNF09, AC-10, AC-15)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each(CASES)('[RF25] %s deja una fila de bitácora y un evento con petición e IP', async (_name, prepare) => {
    const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const operation = await prepare(admin);
    const known = {
      audit: (await prisma.auditLog.findMany({ select: { id: true } })).map((row) => row.id),
      events: (await prisma.domainEvent.findMany({ select: { id: true } })).map((row) => row.id),
    };

    const expected = await operation();

    const rows = await prisma.auditLog.findMany({
      where: { id: { notIn: known.audit }, ...expected.audit },
    });
    expect(rows).toHaveLength(1);
    expect(rows[0]).toMatchObject({ actorId: admin.user.id });
    expect(rows[0]!.requestId).toBeTruthy();
    expect(rows[0]!.ipAddress).toBeTruthy();

    const events = await prisma.domainEvent.findMany({
      where: { id: { notIn: known.events }, type: expected.event.type, aggregateId: expected.event.aggregateId },
    });
    expect(events).toHaveLength(1);
    expect(events[0]).toMatchObject({ aggregateType: expected.event.aggregateType, actorId: admin.user.id });

    expected.check?.(rows[0]!, events[0]!.payload as Record<string, unknown>);
  });
});
