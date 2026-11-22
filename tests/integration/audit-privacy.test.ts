import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { processEvent } from '../../src/modules/events/event.consumer.js';
import { VALID_PASSWORD, bearer, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer } from '../helpers/factories.js';
import { makeTournamentWithCategory } from '../helpers/registrations.js';

const app = createApp();

const PRIVATE = {
  phone: '6671234567',
  newPhone: '6679876543',
  email: 'privado.jugador@ejemplo.mx',
  newEmail: 'nuevo.correo@ejemplo.mx',
  birthDate: '2011-03-09',
  nationalId: 'CURPPRIVADA00001',
};

describe('privacidad en bitácora, eventos, historial y resumen (RNF09, C-15, C-17, AC-18)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Recorre todo el proceso con un jugador con datos de contacto: alta, edición, inscripción, pago, ronda y resultados
  async function fullProcess() {
    const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');
    const as = (token = admin.token) => bearer(token);

    const created = await request(app)
      .post('/api/v1/jugadores')
      .set(...as())
      .send({
        fullName: 'Jugadora Privada de Prueba',
        birthDate: PRIVATE.birthDate,
        sex: 'F',
        email: PRIVATE.email,
        phone: PRIVATE.phone,
        nationalId: PRIVATE.nationalId,
      })
      .expect(201);
    await request(app)
      .patch(`/api/v1/jugadores/${created.body.id}`)
      .set(...as())
      .send({ phone: PRIVATE.newPhone, email: PRIVATE.newEmail })
      .expect(200);

    const { tournament, category } = await makeTournamentWithCategory({ status: 'REGISTRATION_OPEN' });
    // Cuatro inscritos: dos mesas, para poder corregir un resultado antes de que la ronda se cierre
    const rivals = await Promise.all([makePlayer(), makePlayer(), makePlayer()]);
    for (const playerId of [created.body.id as string, ...rivals.map((rival) => rival.id)]) {
      const registration = await request(app)
        .post(`/api/v1/torneos/${tournament.id}/inscripciones`)
        .set(...as())
        .send({ playerId, categoryId: category.id })
        .expect(201);
      await request(app)
        .patch(`/api/v1/torneos/${tournament.id}/inscripciones/${registration.body.id}/pago`)
        .set(...as())
        .expect(200);
    }
    await prisma.tournament.update({ where: { id: tournament.id }, data: { status: 'IN_PROGRESS' } });
    await request(app).post(`/api/v1/torneos/${tournament.id}/rondas/generar`).set(...as()).send({}).expect(201);

    const game = await prisma.game.findFirstOrThrow({ where: { tournamentId: tournament.id } });
    const result = (body: object) =>
      request(app)
        .put(`/api/v1/partidas/${game.id}/resultado`)
        .set(...as())
        .send(body);
    await result({ result: '1-0', reason: 'Capturado en la mesa' }).expect(200);
    await result({ result: '0-1', reason: 'Corrección del árbitro' }).expect(200);

    // El consumidor procesa lo pendiente, como lo haría el trabajador
    for (const event of await prisma.domainEvent.findMany()) await processEvent(event.id);

    return { admin, tournament, game };
  }

  it('[AC-18] ni teléfono, ni correo, ni fecha de nacimiento, ni documento aparecen en ninguna salida de auditoría', async () => {
    const { admin, tournament, game } = await fullProcess();
    const adminRow = await prisma.user.findUniqueOrThrow({ where: { id: admin.user.id } });
    const read = async (path: string) => (await request(app).get(`/api/v1${path}`).set(...bearer(admin.token)).expect(200)).body;

    // Lo almacenado y lo que devuelve la API, recorridos como JSON serializado
    const outputs: Record<string, unknown> = {
      'tabla audit_logs': await prisma.auditLog.findMany(),
      'tabla domain_events': await prisma.domainEvent.findMany(),
      'tabla game_result_history': await prisma.gameResultHistory.findMany(),
      'tabla tournament_summaries': await prisma.tournamentSummary.findMany(),
      'GET /audit-logs': await read('/audit-logs?limit=100'),
      'GET /eventos': await read('/eventos?limit=100'),
      'GET /torneos/:id/resumen': await read(`/torneos/${tournament.id}/resumen`),
      'GET /partidas/:id/historial-resultados': await read(`/partidas/${game.id}/historial-resultados`),
    };
    const forbidden = [
      ...Object.values(PRIVATE),
      admin.email,
      admin.token,
      admin.refreshToken,
      adminRow.passwordHash,
      VALID_PASSWORD,
    ];

    for (const [source, value] of Object.entries(outputs)) {
      const serialized = JSON.stringify(value);
      for (const secret of forbidden) {
        expect(serialized.includes(secret), `${source} contiene «${secret.slice(0, 12)}…»`).toBe(false);
      }
    }
  });

  it('la prueba no es vacua: hay filas en cada fuente y los datos sí existen en el jugador', async () => {
    const { tournament, game } = await fullProcess();

    expect(await prisma.auditLog.count()).toBeGreaterThanOrEqual(8);
    expect(await prisma.domainEvent.count()).toBeGreaterThanOrEqual(5);
    expect(await prisma.gameResultHistory.count({ where: { gameId: game.id } })).toBe(2);
    expect(await prisma.tournamentSummary.count({ where: { tournamentId: tournament.id } })).toBe(1);
    const player = await prisma.player.findFirstOrThrow({ where: { nationalId: PRIVATE.nationalId } });
    expect(player).toMatchObject({ phone: PRIVATE.newPhone, email: PRIVATE.newEmail });
    expect(JSON.stringify(player)).toContain(PRIVATE.birthDate);
  });

  it('el alta y la edición del jugador no dejan bitácora ni evento propios (fuera de alcance de E3.2)', async () => {
    const admin = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const created = await request(app)
      .post('/api/v1/jugadores')
      .set(...bearer(admin.token))
      .send({ fullName: 'Jugador sin rastro', email: PRIVATE.email, phone: PRIVATE.phone })
      .expect(201);
    await request(app)
      .patch(`/api/v1/jugadores/${created.body.id}`)
      .set(...bearer(admin.token))
      .send({ phone: PRIVATE.newPhone })
      .expect(200);

    expect(await prisma.auditLog.count()).toBe(0);
    expect(await prisma.domainEvent.count()).toBe(0);
  });
});
