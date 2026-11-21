import express from 'express';
import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { getRequestContext } from '../../src/lib/request-context.js';
import { createApp } from '../../src/app.js';
import { authenticate } from '../../src/middlewares/authenticate.js';
import { errorHandler } from '../../src/middlewares/error-handler.js';
import { requestId } from '../../src/middlewares/request-id.js';
import { bearer, createSession } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';

const pause = (ms: number) => new Promise<void>((resolve) => setTimeout(resolve, ms));

// Aplicación mínima con los mismos middlewares de la real: lee el contexto después de leer el cuerpo y de varios await
function contextApp() {
  const app = express();
  app.use(requestId);
  app.use(express.json());
  const reply = async (_req: express.Request, res: express.Response) => {
    await pause(Math.random() * 15);
    const before = getRequestContext();
    await pause(Math.random() * 15);
    res.json({ before, after: getRequestContext() });
  };
  app.post('/open', reply);
  app.post('/private', authenticate, reply);
  app.use(errorHandler);
  return app;
}

describe('contexto de la petición en el servidor (RF25, ADR-019)', () => {
  const app = createApp();
  const probe = contextApp();

  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('[RF25] una ruta pública conserva el identificador y la IP, y no tiene actor', async () => {
    const res = await request(probe).post('/open').send({ dato: 1 });

    expect(res.status).toBe(200);
    expect(res.body.before.requestId).toBe(res.headers['x-request-id']);
    expect(res.body.after).toEqual(res.body.before);
    expect(res.body.before.ip).toBeTruthy();
    expect(res.body.before.actorId).toBeUndefined();
  });

  it('[RF25] una ruta autenticada conserva el actor tras el cuerpo y varios await', async () => {
    const session = await createSession(app);

    const res = await request(probe)
      .post('/private')
      .set(...bearer(session.token))
      .send({ dato: 1 });

    expect(res.status).toBe(200);
    expect(res.body.before.actorId).toBe(session.user.id);
    expect(res.body.after.actorId).toBe(session.user.id);
    expect(res.body.after.requestId).toBe(res.headers['x-request-id']);
  });

  it('[RF25] sin token la petición se rechaza antes de tener actor', async () => {
    const res = await request(probe).post('/private').send({});

    expect(res.status).toBe(401);
  });

  it('[RF25] peticiones simultáneas de dos usuarios no mezclan contextos', async () => {
    const [one, two] = [await createSession(app), await createSession(app)];
    const calls = Array.from({ length: 12 }, (_unused, index) => {
      const session = index % 2 === 0 ? one : two;
      return request(probe)
        .post('/private')
        .set(...bearer(session.token))
        .send({ n: index })
        .then((res) => ({ expected: session.user.id, res }));
    });

    const results = await Promise.all(calls);

    const ids = new Set<string>();
    for (const { expected, res } of results) {
      expect(res.status).toBe(200);
      expect(res.body.before.actorId).toBe(expected);
      expect(res.body.after.actorId).toBe(expected);
      expect(res.body.after.requestId).toBe(res.headers['x-request-id']);
      ids.add(res.body.after.requestId);
    }
    expect(ids.size).toBe(12);
  });
});
