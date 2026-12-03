import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { loginUser, uniqueEmail, VALID_PASSWORD } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer, makeRound, makeTournament } from '../helpers/factories.js';
import { makeTournamentWithCategory } from '../helpers/registrations.js';
import { setupRound } from '../helpers/results.js';
import { as, createActors, createScenario, type Actor, type ActorKey, type Scenario } from '../helpers/security.js';

// Asignación masiva (R-SEG-02): los campos que solo controla el servidor no se asignan desde el cuerpo.
// Las pruebas usan SUPER_ADMIN para aislar el efecto del campo: el permiso no es lo que se prueba aquí.

const app = createApp();

const OTRO_ID = '0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f80';
const FECHA_VIEJA = '2001-01-01T00:00:00.000Z';

// Campos que ninguna operación de escritura debe aceptar del cliente
const PROTEGIDOS = { id: OTRO_ID, createdAt: FECHA_VIEJA, updatedAt: FECHA_VIEJA, createdById: OTRO_ID, isActive: false };

describe('[RNF12-plan][R-SEG-02][C-33] asignación masiva en creaciones', () => {
  let s: Scenario;
  let actors: Record<ActorKey, Actor>;
  let admin: Actor;

  beforeAll(async () => {
    await resetDb();
    s = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: s.tournamentId, b: b.tournamentId });
    admin = actors.SUPER_ADMIN;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('POST /auth/register: role, roles, isAdmin y los campos de control no se asignan', async () => {
    const email = uniqueEmail('masivo');
    const res = await request(app)
      .post('/api/v1/auth/register')
      .send({
        email,
        password: VALID_PASSWORD,
        fullName: 'Persona Masiva',
        role: 'SUPER_ADMIN',
        roles: ['SUPER_ADMIN'],
        isAdmin: true,
        passwordHash: 'hash-inyectado',
        failedLoginAttempts: 99,
        lockedUntil: '2099-01-01T00:00:00.000Z',
        ...PROTEGIDOS,
        isActive: false,
      });
    expect(res.status).toBe(201);
    expect(res.body.roles).toEqual([]);

    const usuario = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(usuario.id).not.toBe(OTRO_ID);
    expect(usuario.isActive).toBe(true);
    expect(usuario.failedLoginAttempts).toBe(0);
    expect(usuario.lockedUntil).toBeNull();
    expect(usuario.passwordHash).not.toBe('hash-inyectado');
    expect(usuario.createdAt.getFullYear()).toBeGreaterThan(2020);
    expect(await prisma.userRole.count({ where: { userId: usuario.id } })).toBe(0);

    // La cuenta entra con su contraseña: no quedó bloqueada ni desactivada
    expect((await loginUser(app, email)).status).toBe(200);
  });

  it('POST /torneos: el estado, los contadores y el creador los fija el servidor', async () => {
    const res = await as(
      admin,
      request(app)
        .post('/api/v1/torneos')
        .send({
          name: 'Torneo de asignación masiva',
          startDate: '2026-12-10',
          endDate: '2026-12-11',
          status: 'FINISHED',
          registeredCount: 99,
          registrationCounter: 99,
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(201);

    const torneo = await prisma.tournament.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(torneo.id).not.toBe(OTRO_ID);
    expect(torneo.status).toBe('REGISTRATION_OPEN');
    expect(torneo.registeredCount).toBe(0);
    expect(torneo.registrationCounter).toBe(0);
    expect(torneo.createdById).toBe(admin.userId);
    expect(torneo.isActive).toBe(true);
    expect(torneo.createdAt.getFullYear()).toBeGreaterThan(2020);
  });

  it('POST /categorias: id, creador y estado de baja no se asignan', async () => {
    const res = await as(admin, request(app).post('/api/v1/categorias').send({ name: 'Categoría masiva', ...PROTEGIDOS }));
    expect(res.status).toBe(201);

    const categoria = await prisma.category.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(categoria.id).not.toBe(OTRO_ID);
    expect(categoria.isActive).toBe(true);
    expect(categoria.createdById).toBe(admin.userId);
    expect(categoria.createdAt.getFullYear()).toBeGreaterThan(2020);
  });

  it('POST /jugadores: el rating, el estado, las llaves de nombre y el creador no se asignan', async () => {
    const res = await as(
      admin,
      request(app)
        .post('/api/v1/jugadores')
        .send({
          fullName: 'Jugador Masivo Uno',
          ratingElo: 3000,
          kFactor: 40,
          status: 'ACTIVE',
          nameKey: 'inyectada',
          normalizedName: 'inyectada',
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(201);

    const jugador = await prisma.player.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(jugador.id).not.toBe(OTRO_ID);
    expect(jugador.ratingElo).toBeNull();
    expect(jugador.kFactor).toBeNull();
    expect(jugador.status).toBe('PENDING');
    expect(jugador.nameKey).not.toBe('inyectada');
    expect(jugador.normalizedName).not.toBe('inyectada');
    expect(jugador.createdById).toBe(admin.userId);
  });

  it('POST /torneos/:id/inscripciones: folio, estado, pago y creador los fija el servidor', async () => {
    const { tournament, category } = await makeTournamentWithCategory();
    const jugador = await makePlayer();
    const res = await as(
      admin,
      request(app)
        .post(`/api/v1/torneos/${tournament.id}/inscripciones`)
        .send({
          playerId: jugador.id,
          categoryId: category.id,
          folio: 999,
          status: 'CANCELLED',
          paymentStatus: 'CONFIRMED',
          paymentConfirmedById: OTRO_ID,
          paymentConfirmedAt: FECHA_VIEJA,
          cancelledById: OTRO_ID,
          tournamentId: s.tournamentId,
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(201);

    const inscripcion = await prisma.registration.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(inscripcion.id).not.toBe(OTRO_ID);
    expect(inscripcion.tournamentId).toBe(tournament.id);
    expect(inscripcion.folio).toBe(1);
    expect(inscripcion.status).toBe('ACTIVE');
    expect(inscripcion.paymentStatus).toBe('PENDING');
    expect(inscripcion.paymentConfirmedById).toBeNull();
    expect(inscripcion.cancelledById).toBeNull();
    expect(inscripcion.createdById).toBe(admin.userId);
  });

  it('POST /rondas: el estado y las marcas de tiempo las fija el flujo de la competencia', async () => {
    const torneo = await makeTournament();
    const res = await as(
      admin,
      request(app)
        .post('/api/v1/rondas')
        .send({
          tournamentId: torneo.id,
          number: 1,
          status: 'FINISHED',
          startedAt: FECHA_VIEJA,
          finishedAt: FECHA_VIEJA,
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(201);

    const ronda = await prisma.round.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(ronda.id).not.toBe(OTRO_ID);
    expect(ronda.status).toBe('PENDING');
    expect(ronda.startedAt).toBeNull();
    expect(ronda.finishedAt).toBeNull();
    expect(ronda.isActive).toBe(true);
  });

  it('POST /emparejamientos: el origen y los campos de control no se asignan', async () => {
    // Los emparejamientos solo se crean y editan mientras la ronda está pendiente
    const { tournament } = await setupRound({ roundStatus: 'PENDING' });
    const [blancas, negras] = [await makePlayer(), await makePlayer()];
    const res = await as(
      admin,
      request(app)
        .post('/api/v1/emparejamientos')
        .send({
          tournamentId: tournament.id,
          roundNumber: 1,
          board: 9,
          whitePlayerId: blancas.id,
          blackPlayerId: negras.id,
          origin: 'AUTO',
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(201);

    const emparejamiento = await prisma.pairing.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(emparejamiento.id).not.toBe(OTRO_ID);
    expect(emparejamiento.origin).toBe('MANUAL');
    expect(emparejamiento.isActive).toBe(true);
  });

  it('POST /partidas: el resultado y la versión no se asignan al crear', async () => {
    const [blancas, negras] = [await makePlayer(), await makePlayer()];
    const res = await as(
      admin,
      request(app)
        .post('/api/v1/partidas')
        .send({
          tournamentId: s.tournamentId,
          roundNumber: 1,
          whitePlayerId: blancas.id,
          blackPlayerId: negras.id,
          result: 'WHITE_WINS',
          version: 99,
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(201);

    const partida = await prisma.game.findUniqueOrThrow({ where: { id: res.body.id } });
    expect(partida.id).not.toBe(OTRO_ID);
    expect(partida.result).toBe('PENDING');
    expect(partida.version).toBe(1);
    expect(partida.isActive).toBe(true);
  });
});

describe('[RNF12-plan][R-SEG-02][C-33] asignación masiva en ediciones', () => {
  let s: Scenario;
  let b: Scenario;
  let actors: Record<ActorKey, Actor>;
  let admin: Actor;

  beforeAll(async () => {
    await resetDb();
    s = await createScenario();
    b = await createScenario();
    actors = await createActors(app, { a: s.tournamentId, b: b.tournamentId });
    admin = actors.SUPER_ADMIN;
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('PATCH /torneos/:id: el estado, los contadores y el creador no cambian; la sede sí', async () => {
    const antes = await prisma.tournament.findUniqueOrThrow({ where: { id: s.tournamentId } });
    const res = await as(
      admin,
      request(app)
        .patch(`/api/v1/torneos/${s.tournamentId}`)
        .send({
          venue: 'Sede editada',
          status: 'FINISHED',
          registeredCount: 999,
          registrationCounter: 999,
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(200);

    const despues = await prisma.tournament.findUniqueOrThrow({ where: { id: s.tournamentId } });
    expect(despues.venue).toBe('Sede editada');
    expect(despues.status).toBe(antes.status);
    expect(despues.registeredCount).toBe(antes.registeredCount);
    expect(despues.registrationCounter).toBe(antes.registrationCounter);
    expect(despues.createdById).toBe(antes.createdById);
    expect(despues.isActive).toBe(true);
    expect(despues.createdAt).toEqual(antes.createdAt);
  });

  it('PATCH /categorias/:id: el estado de baja, el creador y las fechas no cambian', async () => {
    const antes = await prisma.category.findUniqueOrThrow({ where: { id: s.categoryId } });
    const res = await as(
      admin,
      request(app).patch(`/api/v1/categorias/${s.categoryId}`).send({ description: 'Descripción editada', ...PROTEGIDOS }),
    );
    expect(res.status).toBe(200);

    const despues = await prisma.category.findUniqueOrThrow({ where: { id: s.categoryId } });
    expect(despues.description).toBe('Descripción editada');
    expect(despues.isActive).toBe(true);
    expect(despues.createdById).toBe(antes.createdById);
    expect(despues.createdAt).toEqual(antes.createdAt);
  });

  it('PATCH /jugadores/:id: las llaves de nombre, el creador y las fechas no cambian', async () => {
    const id = s.playerIds[0]!;
    const antes = await prisma.player.findUniqueOrThrow({ where: { id } });
    const res = await as(
      admin,
      request(app)
        .patch(`/api/v1/jugadores/${id}`)
        .send({ clubCode: 'CLUB-MASIVO', nameKey: 'inyectada', normalizedName: 'inyectada', ...PROTEGIDOS }),
    );
    expect(res.status).toBe(200);

    const despues = await prisma.player.findUniqueOrThrow({ where: { id } });
    expect(despues.clubCode).toBe('CLUB-MASIVO');
    expect(despues.nameKey).toBe(antes.nameKey);
    expect(despues.normalizedName).toBe(antes.normalizedName);
    expect(despues.createdById).toBe(antes.createdById);
    expect(despues.createdAt).toEqual(antes.createdAt);
  });

  it('PATCH /rondas/:id: no se cambia de torneo ni de estado, el número sí', async () => {
    const ronda = await makeRound(s.tournamentId, 2);
    const res = await as(
      admin,
      request(app)
        .patch(`/api/v1/rondas/${ronda.id}`)
        .send({ number: 3, tournamentId: b.tournamentId, status: 'FINISHED', startedAt: FECHA_VIEJA, ...PROTEGIDOS }),
    );
    expect(res.status).toBe(200);

    const despues = await prisma.round.findUniqueOrThrow({ where: { id: ronda.id } });
    expect(despues.number).toBe(3);
    expect(despues.tournamentId).toBe(s.tournamentId);
    expect(despues.status).toBe('PENDING');
    expect(despues.startedAt).toBeNull();
    expect(despues.isActive).toBe(true);
  });

  it('PATCH /emparejamientos/:id: no se mueve a otro torneo ni a otra ronda, la mesa sí', async () => {
    const { tournament } = await setupRound({ roundStatus: 'PENDING' });
    const { id } = await prisma.pairing.findFirstOrThrow({ where: { tournamentId: tournament.id } });
    const antes = await prisma.pairing.findUniqueOrThrow({ where: { id } });
    const res = await as(
      admin,
      request(app)
        .patch(`/api/v1/emparejamientos/${id}`)
        .send({ board: 7, tournamentId: b.tournamentId, roundNumber: 9, origin: 'AUTO', ...PROTEGIDOS }),
    );
    expect(res.status).toBe(200);

    const despues = await prisma.pairing.findUniqueOrThrow({ where: { id } });
    expect(despues.board).toBe(7);
    expect(despues.tournamentId).toBe(antes.tournamentId);
    expect(despues.roundNumber).toBe(antes.roundNumber);
    expect(despues.origin).toBe(antes.origin);
    expect(despues.isActive).toBe(true);
  });

  it('PATCH /partidas/:id: el resultado, la versión y el torneo no cambian; el PGN sí', async () => {
    const id = s.gameIds[1]!;
    const antes = await prisma.game.findUniqueOrThrow({ where: { id } });
    const res = await as(
      admin,
      request(app)
        .patch(`/api/v1/partidas/${id}`)
        .send({
          pgn: '1. e4 e5',
          result: 'DRAW',
          version: 99,
          tournamentId: b.tournamentId,
          roundNumber: 9,
          ...PROTEGIDOS,
        }),
    );
    expect(res.status).toBe(200);

    const despues = await prisma.game.findUniqueOrThrow({ where: { id } });
    expect(despues.pgn).toBe('1. e4 e5');
    expect(despues.result).toBe(antes.result);
    expect(despues.version).toBe(antes.version);
    expect(despues.tournamentId).toBe(antes.tournamentId);
    expect(despues.roundNumber).toBe(antes.roundNumber);
    expect(despues.isActive).toBe(true);
  });

  it('PATCH /partidas/:id/resultado: un campo ajeno se rechaza con 400 y la partida no cambia', async () => {
    const id = s.gameIds[0]!;
    const antes = await prisma.game.findUniqueOrThrow({ where: { id } });
    const res = await as(
      admin,
      request(app).patch(`/api/v1/partidas/${id}/resultado`).send({ result: '1-0', tournamentId: b.tournamentId }),
    );
    expect(res.status).toBe(400);
    expect(await prisma.game.findUniqueOrThrow({ where: { id } })).toEqual(antes);
  });
});
