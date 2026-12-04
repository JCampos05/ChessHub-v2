import express from 'express';
import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { errorHandler } from '../../src/middlewares/error-handler.js';
import { createRateLimiter } from '../../src/middlewares/rate-limit.js';
import { authRouter } from '../../src/modules/auth/auth.routes.js';
import { unknownEmailFailures } from '../../src/modules/auth/lockout.js';
import { loginUser, registerUser, uniqueEmail } from '../helpers/auth.js';
import { prisma } from '../helpers/db.js';

// Fuerza bruta en el inicio de sesión: la respuesta no debe delatar si la cuenta existe.

const app = createApp();

async function intentos(email: string, veces: number) {
  const respuestas = [];
  for (let i = 0; i < veces; i += 1) {
    respuestas.push(await loginUser(app, email, `Incorrecta${i}`));
  }
  return respuestas;
}

describe('[RNF13-plan][R-SEG-06] bloqueo por fallos consecutivos', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('un correo inexistente responde 401 cuatro veces y 429 ACCOUNT_LOCKED a la quinta (H-01)', async () => {
    const respuestas = await intentos(uniqueEmail('fantasma'), 6);
    expect(respuestas.map((r) => r.status)).toEqual([401, 401, 401, 401, 429, 429]);
    for (const r of respuestas.slice(4)) {
      expect(r.body.code).toBe('ACCOUNT_LOCKED');
      expect(Number.isInteger(Number(r.headers['retry-after']))).toBe(true);
      expect(Number(r.headers['retry-after'])).toBeGreaterThan(0);
      expect(Number(r.headers['retry-after'])).toBeLessThanOrEqual(900);
    }
  });

  it('la secuencia y el cuerpo de un correo inexistente son idénticos a los de una cuenta real', async () => {
    const { email: real } = await registerUser(app);
    const delReal = await intentos(real, 6);
    const delFantasma = await intentos(uniqueEmail('fantasma'), 6);

    expect(delFantasma.map((r) => r.status)).toEqual(delReal.map((r) => r.status));
    delReal.forEach((r, i) => {
      const f = delFantasma[i]!;
      expect(f.body.code).toBe(r.body.code);
      expect(f.body.message).toBe(r.body.message);
      expect(f.body.status).toBe(r.body.status);
      expect(f.body.statusCode).toBe(r.body.statusCode);
      expect(Boolean(f.headers['retry-after'])).toBe(Boolean(r.headers['retry-after']));
    });
  });

  it('el bloqueo no depende de mayúsculas ni de espacios alrededor del correo', async () => {
    const base = uniqueEmail('fantasma');
    const variantes = [base, ` ${base.toUpperCase()} `, base, `${base} `, base.toUpperCase()];
    const estados: number[] = [];
    for (const [i, correo] of variantes.entries()) {
      estados.push((await loginUser(app, correo, `Incorrecta${i}`)).status);
    }
    expect(estados).toEqual([401, 401, 401, 401, 429]);
  });

  it('el bloqueo de un correo inexistente no afecta a otro correo', async () => {
    const bloqueado = uniqueEmail('fantasma');
    await intentos(bloqueado, 5);
    expect((await loginUser(app, bloqueado)).status).toBe(429);
    const otro = await loginUser(app, uniqueEmail('fantasma'));
    expect(otro.status).toBe(401);
    expect(otro.body.code).toBe('INVALID_CREDENTIALS');
  });

  it('un correo inexistente bloqueado responde 429 sin importar la contraseña enviada', async () => {
    const correo = uniqueEmail('fantasma');
    await intentos(correo, 5);
    const res = await request(app).post('/api/v1/auth/login').send({ email: correo, password: 'x' });
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('las cuentas reales siguen igual: 401 con contraseña errónea y 200 con la correcta', async () => {
    const { email } = await registerUser(app);
    expect((await loginUser(app, email, 'Incorrecta1')).status).toBe(401);
    const ok = await loginUser(app, email);
    expect(ok.status).toBe(200);
    expect(typeof ok.body.token).toBe('string');
  });
});

describe('[RNF13-plan][R-SEG-06][RF-ACC-04] cuenta real: bloqueo, reinicio y vencimiento', () => {
  it('cuatro fallos dan 401 y el quinto 429 con Retry-After entero de hasta 15 minutos', async () => {
    const { email } = await registerUser(app);
    const respuestas = await intentos(email, 5);
    expect(respuestas.map((r) => r.status)).toEqual([401, 401, 401, 401, 429]);

    const retry = Number(respuestas[4]!.headers['retry-after']);
    expect(Number.isInteger(retry)).toBe(true);
    expect(retry).toBeGreaterThan(0);
    expect(retry).toBeLessThanOrEqual(900);
    expect(respuestas[4]!.body.code).toBe('ACCOUNT_LOCKED');
  });

  it('un inicio de sesión correcto antes del bloqueo reinicia el conteo', async () => {
    const { email } = await registerUser(app);
    expect((await intentos(email, 3)).map((r) => r.status)).toEqual([401, 401, 401]);
    expect((await loginUser(app, email)).status).toBe(200);
    expect((await intentos(email, 5)).map((r) => r.status)).toEqual([401, 401, 401, 401, 429]);
  });

  it('con la cuenta bloqueada, ni la contraseña correcta entra', async () => {
    const { email } = await registerUser(app);
    await intentos(email, 5);
    const res = await loginUser(app, email);
    expect(res.status).toBe(429);
    expect(res.body.code).toBe('ACCOUNT_LOCKED');
    expect(res.body.token).toBeUndefined();
  });

  it('al vencer el bloqueo la cuenta entra de nuevo y el conteo empieza de cero', async () => {
    const { email } = await registerUser(app);
    await intentos(email, 5);
    // El vencimiento se simula moviendo la marca de la base: el reloj del servidor no se toca
    await prisma.user.update({ where: { email }, data: { lockedUntil: new Date(Date.now() - 1000) } });

    // Un fallo después del vencimiento cuenta como el primero
    expect((await intentos(email, 1)).map((r) => r.status)).toEqual([401]);
    expect((await loginUser(app, email)).status).toBe(200);
  });

  it('cuenta real y correo inexistente se comportan igual también tras el vencimiento', async () => {
    const { email: real } = await registerUser(app);
    const fantasma = uniqueEmail('fantasma');
    await intentos(real, 5);
    await intentos(fantasma, 5);

    // Vencimiento: la cuenta real por su marca en la base y el correo inexistente por su contador
    await prisma.user.update({ where: { email: real }, data: { lockedUntil: new Date(Date.now() - 1000) } });
    await unknownEmailFailures.reset(fantasma);

    const delReal = await intentos(real, 5);
    const delFantasma = await intentos(fantasma, 5);
    expect(delReal.map((r) => r.status)).toEqual([401, 401, 401, 401, 429]);
    expect(delFantasma.map((r) => r.status)).toEqual(delReal.map((r) => r.status));
  });

  it('el bloqueo de una cuenta no afecta a otra cuenta real', async () => {
    const { email: bloqueada } = await registerUser(app);
    const { email: libre } = await registerUser(app);
    await intentos(bloqueada, 5);
    expect((await loginUser(app, bloqueada)).status).toBe(429);
    expect((await loginUser(app, libre)).status).toBe(200);
  });

  it('un bloqueo de una cuenta real y el de un correo inexistente tienen la misma forma', async () => {
    const { email } = await registerUser(app);
    const real = (await intentos(email, 5))[4]!;
    const fantasma = (await intentos(uniqueEmail('fantasma'), 5))[4]!;

    expect(Object.keys(fantasma.body).sort()).toEqual(Object.keys(real.body).sort());
    expect(fantasma.body.message).toBe(real.body.message);
    expect(Math.abs(Number(fantasma.headers['retry-after']) - Number(real.headers['retry-after']))).toBeLessThanOrEqual(2);
  });
});

describe('[RNF13-plan][R-SEG-06] límite por IP con el limitador activo', () => {
  // La aplicación real desactiva los limitadores en pruebas para no frenar la suite; aquí se monta el router de
  // autenticación detrás de un limitador activo con el mismo límite (10 por minuto) de /auth/*
  const limitada = express();
  limitada.use(express.json());
  limitada.use('/api/v1/auth', createRateLimiter({ windowMs: 60_000, limit: 10, skipInTest: false }), authRouter);
  limitada.use(errorHandler);

  it('la petición número 11 desde la misma IP responde 429 TOO_MANY_REQUESTS con Retry-After', async () => {
    const estados: number[] = [];
    let ultima: request.Response | undefined;
    for (let i = 0; i < 11; i += 1) {
      // Correos distintos: aquí se prueba el límite por IP, no el bloqueo por cuenta
      ultima = await request(limitada).post('/api/v1/auth/login').send({ email: uniqueEmail('ip'), password: 'Incorrecta1' });
      estados.push(ultima.status);
    }
    expect(estados.slice(0, 10)).toEqual(Array(10).fill(401));
    expect(estados[10]).toBe(429);
    expect(ultima!.body.code).toBe('TOO_MANY_REQUESTS');
    expect(Number(ultima!.headers['retry-after'])).toBeGreaterThan(0);
    expect(Number.isInteger(Number(ultima!.headers['retry-after']))).toBe(true);
  });

  it('con el límite superado ni siquiera una contraseña correcta llega al servicio de acceso', async () => {
    const { email } = await registerUser(app);
    const res = await request(limitada).post('/api/v1/auth/login').send({ email, password: 'Clave12345' });
    expect(res.status).toBe(429);
    expect(res.body.token).toBeUndefined();
  });

  it('la aplicación real no limita en pruebas: más de diez accesos seguidos no se frenan por IP', async () => {
    const estados: number[] = [];
    for (let i = 0; i < 12; i += 1) {
      estados.push((await loginUser(app, uniqueEmail('libre'), 'Incorrecta1')).status);
    }
    expect(estados).not.toContain(429);
  });
});
