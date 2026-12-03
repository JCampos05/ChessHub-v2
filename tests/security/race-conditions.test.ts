import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, createSession, loginUser, registerUser, sessionWithRole, uniqueEmail } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { enrollPlayers, makeTournamentWithCategory } from '../helpers/registrations.js';

// Carreras: peticiones simultáneas contra el mismo recurso. Las aserciones no dependen del orden de llegada,
// solo de lo que la base de datos debe garantizar sea cual sea ese orden.

const app = createApp();
const SIMULTANEAS = 10;

const estados = (respuestas: { status: number }[]) => respuestas.map((r) => r.status).sort((a, b) => a - b);
const cuenta = (respuestas: { status: number }[], estado: number) => respuestas.filter((r) => r.status === estado).length;

describe('[RNF13-plan][R-SEG-07] carreras de cuentas y sesiones', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('diez registros simultáneos del mismo correo: una 201, nueve 409 y una sola fila', async () => {
    const email = uniqueEmail('carrera');
    const respuestas = await Promise.all(
      Array.from({ length: SIMULTANEAS }, () =>
        request(app).post('/api/v1/auth/register').send({ email, password: 'Clave12345', fullName: 'Persona de Prueba' }),
      ),
    );

    expect(cuenta(respuestas, 201)).toBe(1);
    expect(cuenta(respuestas, 409)).toBe(SIMULTANEAS - 1);
    expect(respuestas.some((r) => r.status >= 500)).toBe(false);
    for (const r of respuestas.filter((x) => x.status === 409)) expect(r.body.code).toBe('EMAIL_ALREADY_REGISTERED');
    expect(await prisma.user.count({ where: { email } })).toBe(1);
  });

  it('el mismo correo con otra capitalización y espacios tampoco duplica la cuenta', async () => {
    const email = uniqueEmail('carrera');
    const variantes = Array.from({ length: SIMULTANEAS }, (_, i) => (i % 2 === 0 ? email : ` ${email.toUpperCase()} `));
    const respuestas = await Promise.all(
      variantes.map((correo) =>
        request(app).post('/api/v1/auth/register').send({ email: correo, password: 'Clave12345', fullName: 'Persona de Prueba' }),
      ),
    );

    expect(cuenta(respuestas, 201)).toBe(1);
    expect(respuestas.some((r) => r.status >= 500)).toBe(false);
    expect(await prisma.user.count({ where: { email: { equals: email, mode: 'insensitive' } } })).toBe(1);
  });

  it('diez canjes simultáneos del mismo refresh token: ningún 500 y como máximo uno devuelve tokens (H-05)', async () => {
    const sesion = await createSession(app);
    const respuestas = await Promise.all(
      Array.from({ length: SIMULTANEAS }, () => request(app).post('/api/v1/auth/refresh-token').send({ refreshToken: sesion.refreshToken })),
    );

    expect(respuestas.some((r) => r.status >= 500)).toBe(false);
    const exitosas = respuestas.filter((r) => r.status === 200);
    expect(exitosas.length).toBeLessThanOrEqual(1);
    for (const r of respuestas.filter((x) => x.status !== 200)) {
      expect(r.status).toBe(401);
      expect(r.body.code).toBe('REFRESH_TOKEN_INVALID');
    }

    // Un canje repetido se trata como reutilización: la sesión queda revocada y ya no sirve ningún token de ella
    if (exitosas.length === 1 && respuestas.length > 1) {
      const fila = await prisma.session.findFirstOrThrow({ where: { userId: sesion.user.id } });
      expect(fila.revokedAt).not.toBeNull();
      expect(fila.revokedReason).toBe('REFRESH_REUSE');
    }
  });

  it('diez fallos de login simultáneos de una cuenta real: ningún 500 y la cuenta queda bloqueada', async () => {
    const { email } = await registerUser(app);
    const respuestas = await Promise.all(Array.from({ length: SIMULTANEAS }, (_, i) => loginUser(app, email, `Incorrecta${i}`)));

    expect(respuestas.some((r) => r.status >= 500)).toBe(false);
    expect(respuestas.every((r) => r.status === 401 || r.status === 429)).toBe(true);
    // Los incrementos son atómicos: los primeros cuatro fallos siempre son 401 y el quinto activa el bloqueo
    expect(cuenta(respuestas, 401)).toBeGreaterThanOrEqual(4);
    expect(cuenta(respuestas, 429)).toBeGreaterThanOrEqual(1);
    for (const r of respuestas.filter((x) => x.status === 429)) expect(r.body.code).toBe('ACCOUNT_LOCKED');

    const fila = await prisma.user.findUniqueOrThrow({ where: { email } });
    expect(fila.lockedUntil).not.toBeNull();
    const segundos = (fila.lockedUntil!.getTime() - Date.now()) / 1000;
    expect(segundos).toBeGreaterThan(0);
    expect(segundos).toBeLessThanOrEqual(900);
    // Tras el bloqueo el contador se reinicia: nunca queda en cinco o más sin bloqueo vigente
    expect(fila.failedLoginAttempts).toBeLessThan(5);

    const correcta = await loginUser(app, email);
    expect(correcta.status).toBe(429);
    expect(correcta.body.token).toBeUndefined();
  });
});

describe('[RNF13-plan][R-SEG-07] carreras de torneo', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const admin = () => sessionWithRole(app, 'FEDERATION_ADMIN');
  const estadoDe = async (id: string) => (await prisma.tournament.findUniqueOrThrow({ where: { id } })).status;

  it('dos cambios de estado simultáneos a destinos incompatibles: uno se aplica y el otro 422', async () => {
    const { tournament, category } = await makeTournamentWithCategory({ status: 'REGISTRATION_CLOSED' });
    await enrollPlayers(tournament.id, category.id, 4);
    const { token } = await admin();

    // Desde «inscripciones cerradas» ninguno de los dos destinos es alcanzable desde el otro
    const respuestas = await Promise.all(
      (['IN_PROGRESS', 'REGISTRATION_OPEN'] as const).map((estado) =>
        request(app).patch(`/api/v1/torneos/${tournament.id}/estado`).set(...bearer(token)).send({ estado }),
      ),
    );

    expect(estados(respuestas)).toEqual([200, 422]);
    const ganadora = respuestas.find((r) => r.status === 200)!;
    expect(await estadoDe(tournament.id)).toBe(ganadora.body.status);
    expect(await prisma.stateChange.count({ where: { entityType: 'TOURNAMENT', entityId: tournament.id } })).toBe(1);
    expect(respuestas.find((r) => r.status === 422)!.body.code).toBe('INVALID_STATE_TRANSITION');
  });

  it('el mismo cambio de estado repetido a la vez se aplica una sola vez', async () => {
    const { tournament } = await makeTournamentWithCategory({ status: 'REGISTRATION_OPEN' });
    const { token } = await admin();

    const respuestas = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).patch(`/api/v1/torneos/${tournament.id}/estado`).set(...bearer(token)).send({ estado: 'REGISTRATION_CLOSED' }),
      ),
    );

    expect(cuenta(respuestas, 200)).toBe(1);
    expect(cuenta(respuestas, 422)).toBe(4);
    expect(respuestas.some((r) => r.status >= 500)).toBe(false);
    expect(await prisma.stateChange.count({ where: { entityType: 'TOURNAMENT', entityId: tournament.id } })).toBe(1);
  });

  it('dos generaciones simultáneas de la misma ronda: una 201, una 409 y sin mesas duplicadas', async () => {
    const { tournament, category } = await makeTournamentWithCategory({ status: 'IN_PROGRESS' });
    await enrollPlayers(tournament.id, category.id, 4);
    const { token } = await admin();

    const respuestas = await Promise.all(
      [1, 2].map(() => request(app).post(`/api/v1/torneos/${tournament.id}/rondas/generar`).set(...bearer(token)).send({})),
    );

    expect(estados(respuestas)).toEqual([201, 409]);
    expect(respuestas.find((r) => r.status === 409)!.body.code).toBe('PREVIOUS_ROUND_UNFINISHED');
    expect(await prisma.round.count({ where: { tournamentId: tournament.id } })).toBe(1);
    expect(await prisma.pairing.count({ where: { tournamentId: tournament.id } })).toBe(2);
    expect(await prisma.game.count({ where: { tournamentId: tournament.id } })).toBe(2);
  });

  it('confirmar el mismo pago a la vez: una 200, el resto 409 y una sola bitácora', async () => {
    const { tournament, category } = await makeTournamentWithCategory({ status: 'REGISTRATION_OPEN' });
    await enrollPlayers(tournament.id, category.id, 1);
    const inscripcion = await prisma.registration.findFirstOrThrow({ where: { tournamentId: tournament.id } });
    const { token } = await admin();

    const respuestas = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).patch(`/api/v1/torneos/${tournament.id}/inscripciones/${inscripcion.id}/pago`).set(...bearer(token)).send({}),
      ),
    );

    expect(cuenta(respuestas, 200)).toBe(1);
    expect(cuenta(respuestas, 409)).toBe(4);
    expect(respuestas.some((r) => r.status >= 500)).toBe(false);
    for (const r of respuestas.filter((x) => x.status === 409)) expect(r.body.code).toBe('PAYMENT_ALREADY_CONFIRMED');

    const fila = await prisma.registration.findUniqueOrThrow({ where: { id: inscripcion.id } });
    expect(fila.paymentStatus).not.toBe('PENDING');
    expect(await prisma.auditLog.count({ where: { entityType: 'registration', entityId: inscripcion.id, action: 'UPDATE' } })).toBe(1);
  });

  it('cancelar la misma inscripción a la vez: todas 200, un solo cupo liberado y una sola bitácora', async () => {
    const { tournament, category } = await makeTournamentWithCategory({ status: 'REGISTRATION_OPEN' });
    await enrollPlayers(tournament.id, category.id, 3);
    const inscripcion = await prisma.registration.findFirstOrThrow({ where: { tournamentId: tournament.id } });
    const { token } = await admin();
    const antes = await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } });

    const respuestas = await Promise.all(
      Array.from({ length: 5 }, () =>
        request(app).delete(`/api/v1/torneos/${tournament.id}/inscripciones/${inscripcion.id}`).set(...bearer(token)),
      ),
    );

    expect(respuestas.every((r) => r.status === 200)).toBe(true);
    const fila = await prisma.registration.findUniqueOrThrow({ where: { id: inscripcion.id } });
    expect(fila.status).toBe('CANCELLED');
    const despues = await prisma.tournament.findUniqueOrThrow({ where: { id: tournament.id } });
    expect(despues.registeredCount).toBe(antes.registeredCount - 1);
    expect(
      await prisma.auditLog.count({ where: { entityType: 'registration', entityId: inscripcion.id, action: 'STATE_CHANGE' } }),
    ).toBe(1);
  });
});
