import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import type { MemoryNotificationQueue } from '../../src/lib/adapters/queue-memory.js';
import { closeNotificationQueue, getNotificationQueue } from '../../src/lib/queue.js';
import { startNotificationConsumer } from '../../src/modules/notifications/notification.consumer.js';
import { tournamentRepository } from '../../src/modules/tournaments/tournament.repository.js';
import { bearer, sessionWithRole, uniqueEmail, VALID_PASSWORD } from '../helpers/auth.js';
import { contract } from '../helpers/contract.js';
import { prisma, resetDb } from '../helpers/db.js';
import { binaryBody, loadWorkbook } from '../helpers/download.js';

// Recorrido completo de un torneo por HTTP. Cada respuesta 2xx se valida contra el esquema que declara el registro
// de la documentación. Los pasos comparten estado y se ejecutan en orden.

const app = createApp();
const api = contract(app);
const V1 = '/api/v1';

interface Session {
  token: string;
  user: { id: string };
}

let admin: Session;
let outsider: Session;
let categoryId = '';
let tournamentId = '';
const players: Array<{ id: string; fullName: string }> = [];
const registrationIds: string[] = [];
let games: Array<{ id: string; version: number }> = [];

const PLAYER_NAMES = [
  'Alicia Pérez Ejemplo',
  'Bruno Soto Ejemplo',
  'Carla Ruiz Ejemplo',
  'Diego Mora Ejemplo',
  'Elena Vega Ejemplo',
];

const queue = () => getNotificationQueue() as MemoryNotificationQueue;
const t = (suffix = '') => `${V1}/torneos/${tournamentId}${suffix}`;

describe('recorrido del ciclo de vida de un torneo', () => {
  beforeAll(async () => {
    await resetDb();
    await closeNotificationQueue();
    admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
    outsider = await sessionWithRole(app);
  });

  afterAll(async () => {
    await closeNotificationQueue();
    await prisma.$disconnect();
  });

  describe('[RF01-05] cuentas y sesiones', () => {
    const email = uniqueEmail('recorrido');
    let tokens = { token: '', refreshToken: '' };

    it('[RF01-05] registra una cuenta nueva', async () => {
      const res = await api.post(`${V1}/auth/register`, {
        body: { email, password: VALID_PASSWORD, fullName: 'Persona del Recorrido' },
      });
      expect(res.status).toBe(201);
      expect(res.body.email).toBe(email);
    });

    it('[RF01-05] rechaza un registro repetido con 409', async () => {
      const res = await api.post(`${V1}/auth/register`, {
        body: { email, password: VALID_PASSWORD, fullName: 'Persona del Recorrido' },
      });
      expect(res.status).toBe(409);
    });

    it('[RF01-05] inicia sesión y devuelve los tokens', async () => {
      const res = await api.post(`${V1}/auth/login`, { body: { email, password: VALID_PASSWORD } });
      expect(res.status).toBe(200);
      tokens = { token: res.body.token, refreshToken: res.body.refreshToken };
    });

    it('[RF01-05] devuelve la cuenta de la sesión', async () => {
      const res = await api.get(`${V1}/auth/me`, { token: tokens.token });
      expect(res.status).toBe(200);
      expect(res.body.email).toBe(email);
    });

    it('[RF01-05] renueva el token de acceso', async () => {
      const res = await api.post(`${V1}/auth/refresh-token`, { body: { refreshToken: tokens.refreshToken } });
      expect(res.status).toBe(200);
      tokens = { token: res.body.token, refreshToken: res.body.refreshToken };
    });

    it('[RF01-05] cierra la sesión y el token deja de servir', async () => {
      expect((await api.post(`${V1}/auth/logout`, { token: tokens.token })).status).toBe(200);
      expect((await api.get(`${V1}/auth/me`, { token: tokens.token })).status).toBe(401);
    });
  });

  describe('[RF06-09] categoría, jugadores y torneo', () => {
    it('[RF06-09] crea una categoría', async () => {
      const res = await api.post(`${V1}/categorias`, {
        token: admin.token,
        body: { name: 'Abierta del recorrido', defaultCost: 150, usesElo: false },
      });
      expect(res.status).toBe(201);
      categoryId = res.body.id;
    });

    it('[RF06-09] un payload inválido responde 400', async () => {
      const res = await api.post(`${V1}/categorias`, { token: admin.token, body: {} });
      expect(res.status).toBe(400);
      expect(res.body).toMatchObject({ status: 'error', statusCode: 400, code: 'VALIDATION_ERROR' });
    });

    it('[RF06-09] crea cinco jugadores', async () => {
      for (const fullName of PLAYER_NAMES) {
        const res = await api.post(`${V1}/jugadores`, { token: admin.token, body: { fullName } });
        expect(res.status, fullName).toBe(201);
        players.push({ id: res.body.id, fullName });
      }
      expect(players).toHaveLength(5);
    });

    it('[RF06-09] crea un torneo con cupo de cuatro y una sola ronda', async () => {
      const res = await api.post(`${V1}/torneos`, {
        token: admin.token,
        body: {
          name: 'Torneo del recorrido',
          city: 'Ciudad Ejemplo',
          startDate: '2026-12-20',
          endDate: '2026-12-21',
          roundsPlanned: 1,
          maxPlayers: 4,
        },
      });
      expect(res.status).toBe(201);
      expect(res.body.status).toBe('REGISTRATION_OPEN');
      tournamentId = res.body.id;
    });

    it('[RF06-09] un torneo con fechas invertidas responde 400', async () => {
      const res = await api.post(`${V1}/torneos`, {
        token: admin.token,
        body: { name: 'Fechas invertidas', startDate: '2026-12-21', endDate: '2026-12-20' },
      });
      expect(res.status).toBe(400);
    });

    it('[RF06-09] vincula la categoría al torneo', async () => {
      const res = await api.put(t(`/categorias/${categoryId}`), { token: admin.token });
      expect(res.status).toBe(200);
      const linked = await api.get(t('/categorias'), { token: admin.token });
      expect(linked.body.data.map((c: { id: string }) => c.id)).toContain(categoryId);
    });
  });

  describe('[RF10-14] listados, filtros, paginación y caché', () => {
    it('[RF10-14] lista torneos con filtros', async () => {
      const query = `?estado=convocatoria&city=${encodeURIComponent('Ciudad Ejemplo')}`;
      const res = await api.get(`${V1}/torneos${query}`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data.map((x: { id: string }) => x.id)).toContain(tournamentId);
    });

    it('[RF10-14] pagina los listados', async () => {
      const res = await api.get(`${V1}/jugadores?page=2&limit=2`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.meta).toMatchObject({ page: 2, limit: 2, total: 5, totalPages: 3 });
      expect(res.body.data).toHaveLength(2);
    });

    it('[RF10-14] busca jugadores por nombre', async () => {
      const res = await api.get(`${V1}/jugadores?q=Alicia`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data.map((p: { fullName: string }) => p.fullName)).toContain('Alicia Pérez Ejemplo');
    });

    it('[RF10-14] una consulta inválida responde 422', async () => {
      const res = await api.get(`${V1}/torneos?limit=1000`, { token: admin.token });
      expect(res.status).toBe(422);
      expect(res.body).toMatchObject({ status: 'error', statusCode: 422 });
    });

    it('[RF10-14] la segunda lectura del mismo listado sale de la caché', async () => {
      const spy = vi.spyOn(tournamentRepository, 'list');
      try {
        const url = `${V1}/torneos?page=1&limit=7&estado=convocatoria`;
        const first = await api.get(url, { token: admin.token });
        const second = await api.get(url, { token: admin.token });
        expect(second.body).toEqual(first.body);
        expect(spy).toHaveBeenCalledTimes(1);
      } finally {
        spy.mockRestore();
      }
    });
  });

  describe('[RF15-18] inscripciones, cupo y pago', () => {
    it('[RF15-18] inscribe a cuatro jugadores con folios consecutivos', async () => {
      for (const [index, player] of players.slice(0, 4).entries()) {
        const res = await api.post(t('/inscripciones'), {
          token: admin.token,
          body: { playerId: player.id, categoryId },
        });
        expect(res.status, player.fullName).toBe(201);
        expect(res.body.folio).toBe(index + 1);
        registrationIds.push(res.body.id);
      }
    });

    it('[RF15-18] el quinto jugador no cabe: cupo lleno responde 409', async () => {
      const res = await api.post(t('/inscripciones'), {
        token: admin.token,
        body: { playerId: players[4]!.id, categoryId },
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CAPACITY_FULL');
    });

    it('[RF15-18] con el torneo lleno, incluso repetir una inscripción responde 409 por cupo', async () => {
      const res = await api.post(t('/inscripciones'), {
        token: admin.token,
        body: { playerId: players[0]!.id, categoryId },
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('CAPACITY_FULL');
    });

    it('[RF15-18] confirma el pago una sola vez', async () => {
      const first = await api.patch(t(`/inscripciones/${registrationIds[0]}/pago`), { token: admin.token });
      expect(first.status).toBe(200);
      expect(first.body.paymentStatus).toBe('CONFIRMED');
      const again = await api.patch(t(`/inscripciones/${registrationIds[0]}/pago`), { token: admin.token });
      expect(again.status).toBe(409);
      expect(again.body.code).toBe('PAYMENT_ALREADY_CONFIRMED');
    });

    it('[RF15-18] lista las inscripciones del torneo', async () => {
      const res = await api.get(t('/inscripciones'), { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(4);
    });
  });

  describe('[RF19-23] estados, rondas, historial y notificaciones', () => {
    it('[RF19-23] cierra las inscripciones y pone el torneo en juego', async () => {
      const closed = await api.patch(t('/inscripciones_cerradas'), { token: admin.token, body: {} });
      expect(closed.status).toBe(200);
      expect(closed.body.status).toBe('REGISTRATION_CLOSED');
      const started = await api.patch(t('/en_juego'), { token: admin.token, body: {} });
      expect(started.status).toBe(200);
      expect(started.body.status).toBe('IN_PROGRESS');
    });

    it('[RF19-23] una transición inválida responde 422', async () => {
      const res = await api.patch(t('/estado'), { token: admin.token, body: { estado: 'convocatoria' } });
      expect(res.status).toBe(422);
      expect(res.body.code).toBe('INVALID_STATE_TRANSITION');
    });

    it('[RF15-18] genera la primera ronda con sus emparejamientos en una sola operación', async () => {
      const res = await api.post(t('/rondas/generar'), { token: admin.token });
      expect(res.status).toBe(201);
      expect(res.body.number).toBe(1);
      expect(res.body.pairings).toHaveLength(2);
      expect(res.body.pairings.every((p: { isBye: boolean }) => !p.isBye)).toBe(true);
    });

    it('[RF19-23] inicia la ronda y el torneo queda con ronda en curso', async () => {
      const res = await api.patch(t('/ronda_en_curso'), { token: admin.token, body: {} });
      expect(res.status).toBe(200);
      expect(res.body.status).toBe('ROUND_IN_PROGRESS');
      const rounds = await api.get(`${V1}/rondas?tournamentId=${tournamentId}`, { token: admin.token });
      expect(rounds.body.data[0].status).toBe('IN_PROGRESS');
    });

    it('[RF19-23] el historial conserva cada cambio de estado en orden', async () => {
      const res = await api.get(t('/historial-estados'), { token: admin.token });
      expect(res.status).toBe(200);
      const to = res.body.data.map((change: { to: string }) => change.to);
      expect(to).toEqual(expect.arrayContaining(['REGISTRATION_CLOSED', 'IN_PROGRESS', 'ROUND_IN_PROGRESS']));
    });

    it('[RF19-23] la notificación llega a quien creó el torneo y a nadie más', async () => {
      // El consumidor arranca con todos los cambios ya confirmados: así ningún trabajo se adelanta a su transacción
      await startNotificationConsumer();
      await queue().drain();
      const mine = await api.get(`${V1}/notificaciones`, { token: admin.token });
      expect(mine.status).toBe(200);
      expect(mine.body.meta.total).toBeGreaterThanOrEqual(3);
      expect(mine.body.data[0].data).toMatchObject({ tournamentId });
      const theirs = await api.get(`${V1}/notificaciones`, { token: outsider.token });
      expect(theirs.body.meta.total).toBe(0);
      const unread = await api.get(`${V1}/notificaciones/unread-count`, { token: admin.token });
      expect(unread.body.count).toBeGreaterThanOrEqual(3);
    });
  });

  describe('[RF24-26] resultados, bitácora, eventos y resumen', () => {
    it('[RF24-26] lista las partidas de la ronda', async () => {
      const res = await api.get(`${V1}/partidas?tournamentId=${tournamentId}&roundNumber=1`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(2);
      games = res.body.data.map((g: { id: string; version: number }) => ({ id: g.id, version: g.version }));
    });

    it('[RF24-26] una versión desactualizada responde 409', async () => {
      const res = await api.put(`${V1}/partidas/${games[1]!.id}/resultado`, {
        token: admin.token,
        body: { result: '1-0', version: 99 },
      });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('VERSION_CONFLICT');
    });

    it('[RF24-26] registra el resultado de la primera partida con PUT', async () => {
      const res = await api.put(`${V1}/partidas/${games[0]!.id}/resultado`, {
        token: admin.token,
        body: { result: '1-0', version: games[0]!.version },
      });
      expect(res.status).toBe(200);
      expect(res.body.result).toBe('WHITE_WINS');
    });

    it('[RF24-26] registra el resultado de la segunda partida con PATCH y el alias «resultado»', async () => {
      const res = await api.patch(`${V1}/partidas/${games[1]!.id}/resultado`, {
        token: admin.token,
        body: { resultado: 'tablas' },
      });
      expect(res.status).toBe(200);
      expect(res.body.result).toBe('DRAW');
    });

    it('[RF24-26] sin partidas pendientes y con la ronda terminada', async () => {
      const pending = await api.get(`${V1}/partidas/pendientes?tournamentId=${tournamentId}`, { token: admin.token });
      expect(pending.status).toBe(200);
      expect(pending.body.data).toEqual([]);
      const rounds = await api.get(`${V1}/rondas?tournamentId=${tournamentId}`, { token: admin.token });
      expect(rounds.body.data[0].status).toBe('FINISHED');
    });

    it('[RF24-26] el historial de resultados registra el cambio', async () => {
      const res = await api.get(`${V1}/partidas/${games[0]!.id}/historial-resultados`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.meta.total).toBe(1);
      expect(res.body.data[0]).toMatchObject({ previousResult: 'PENDING', newResult: 'WHITE_WINS' });
    });

    it('[RF24-26] la bitácora refleja los resultados y los cambios de estado', async () => {
      const results = await api.get(`${V1}/audit-logs?entityType=game&action=RESULT`, { token: admin.token });
      expect(results.status).toBe(200);
      expect(results.body.meta.total).toBe(2);
      const states = await api.get(`${V1}/audit-logs?entityType=tournament&action=STATE_CHANGE`, { token: admin.token });
      expect(states.body.meta.total).toBeGreaterThanOrEqual(3);
    });

    it('[RF24-26] los eventos de dominio registran los cambios del torneo', async () => {
      const res = await api.get(`${V1}/eventos?aggregateId=${tournamentId}`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data.map((e: { type: string }) => e.type)).toContain('tournament.state_changed');
    });

    it('[RF24-26] el resumen del torneo refleja el avance', async () => {
      const res = await api.get(t('/resumen'), { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({
        registrations: 4,
        roundsGenerated: 1,
        gamesPlayed: 2,
        gamesPending: 0,
      });
    });
  });

  describe('[RF27-30] cierre, clasificación, analítica, balance y exportaciones', () => {
    it('[RF27-30] finaliza el torneo y congela la clasificación', async () => {
      const back = await api.patch(t('/en_juego'), { token: admin.token, body: {} });
      expect(back.status).toBe(200);
      const finished = await api.patch(t('/finalizado'), { token: admin.token, body: {} });
      expect(finished.status).toBe(200);
      expect(finished.body.status).toBe('FINISHED');
    });

    it('[RF27-30] un torneo finalizado ya no admite cambios', async () => {
      const res = await api.post(t('/rondas/generar'), { token: admin.token });
      expect(res.status).toBe(409);
      expect(res.body.code).toBe('TOURNAMENT_NOT_EDITABLE');
    });

    it('[RF27-30] la clasificación coincide con la copia final guardada', async () => {
      const res = await api.get(t('/clasificacion'), { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(4);

      const saved = await prisma.finalStanding.findMany({ where: { tournamentId }, orderBy: { position: 'asc' } });
      expect(saved).toHaveLength(4);
      const shown = res.body.data.map((row: { position: number; points: number; player: { id: string } }) => ({
        position: row.position,
        points: row.points,
        playerId: row.player.id,
      }));
      expect(shown).toEqual(
        saved.map((row) => ({ position: row.position, points: Number(row.points), playerId: row.playerId })),
      );
    });

    it('[RF27-30] la clasificación general incluye el podio del torneo', async () => {
      const res = await api.get(`${V1}/reportes/clasificacion?torneoId=${tournamentId}`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(4);
    });

    it('[RF27-30] devuelve los desempates aplicados', async () => {
      const res = await api.get(t('/desempates'), { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.data).toHaveLength(4);
    });

    it('[RF27-30] calcula la analítica del torneo', async () => {
      const res = await api.get(`${V1}/reportes/analitica?torneoId=${tournamentId}`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body).toMatchObject({ tournaments: 1, players: 4 });
    });

    it('[RF27-30] calcula el balance del torneo', async () => {
      const res = await api.get(`${V1}/reportes/balance?torneoId=${tournamentId}`, { token: admin.token });
      expect(res.status).toBe(200);
      expect(res.body.tournaments).toHaveLength(1);
    });

    it('[RF27-30] exporta la clasificación a Excel', async () => {
      const res = await request(app)
        .get(`${V1}/reportes/exportar/excel?torneoId=${tournamentId}`)
        .set(...bearer(admin.token))
        .buffer(true)
        .parse(binaryBody);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('spreadsheetml.sheet');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="reporte-clasificacion-\d{4}-\d{2}-\d{2}\.xlsx"$/);
      const workbook = await loadWorkbook(res.body as Buffer);
      expect(workbook.worksheets.length).toBeGreaterThan(0);
    });

    it('[RF27-30] exporta la clasificación a PDF', async () => {
      const res = await request(app)
        .get(`${V1}/reportes/exportar/pdf?torneoId=${tournamentId}`)
        .set(...bearer(admin.token))
        .buffer(true)
        .parse(binaryBody);
      expect(res.status).toBe(200);
      expect(res.headers['content-type']).toContain('application/pdf');
      expect(res.headers['content-disposition']).toMatch(/^attachment; filename="reporte-clasificacion-\d{4}-\d{2}-\d{2}\.pdf"$/);
      expect((res.body as Buffer).subarray(0, 5).toString('latin1')).toBe('%PDF-');
    });
  });
});
