import request from 'supertest';
import { afterAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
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
