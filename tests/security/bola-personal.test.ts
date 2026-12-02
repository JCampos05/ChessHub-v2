import { randomUUID } from 'node:crypto';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import type { Permission } from '../../src/domain/permissions/catalog.js';
import { createSession, grantScopedRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer } from '../helpers/factories.js';
import {
  actorHas,
  as,
  createActors,
  createScenario,
  type Actor,
  type ActorKey,
  type Scenario,
} from '../helpers/security.js';
import { CLASSIFICATION } from './route-classification.js';

// BOLA sobre recursos de la propia cuenta, permisos globales y ámbito federativo.

const app = createApp();

describe('[RNF11-plan][R-SEG-01][RNF-04] recursos propios', () => {
  let actors: Record<ActorKey, Actor>;
  let propia: { id: string };

  beforeAll(async () => {
    await resetDb();
    const a = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
    propia = await prisma.notification.create({
      data: { userId: actors.ownOrganizer.userId!, type: 'TEST', title: 'Aviso', body: 'Cuerpo', dedupeKey: 'seguridad-1' },
    });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('una notificación ajena responde 404 igual que una inexistente y no cambia', async () => {
    const ajena = await as(actors.foreignOrganizer, request(app).patch(`/api/v1/notificaciones/${propia.id}/leida`));
    const inexistente = await as(actors.foreignOrganizer, request(app).patch(`/api/v1/notificaciones/${randomUUID()}/leida`));

    expect(ajena.status).toBe(404);
    expect(inexistente.status).toBe(404);
    expect(ajena.body.code).toBe(inexistente.body.code);
    expect(ajena.body.message).toBe(inexistente.body.message);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: propia.id } })).readAt).toBeNull();
  });

  it('el listado y el conteo de notificaciones solo incluyen las de la cuenta', async () => {
    const ajeno = await as(actors.foreignOrganizer, request(app).get('/api/v1/notificaciones'));
    expect(ajeno.status).toBe(200);
    expect(JSON.stringify(ajeno.body)).not.toContain(propia.id);

    const conteoAjeno = await as(actors.foreignOrganizer, request(app).get('/api/v1/notificaciones/unread-count'));
    expect(conteoAjeno.body.count).toBe(0);

    const conteoPropio = await as(actors.ownOrganizer, request(app).get('/api/v1/notificaciones/unread-count'));
    expect(conteoPropio.body.count).toBe(1);
  });

  it('marcar todas como leídas solo afecta a la cuenta que lo pide', async () => {
    const res = await as(actors.foreignOrganizer, request(app).patch('/api/v1/notificaciones/leer-todas'));
    expect(res.status).toBe(200);
    expect(res.body.updated).toBe(0);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: propia.id } })).readAt).toBeNull();
  });

  it('la dueña sí puede marcar su notificación como leída', async () => {
    const res = await as(actors.ownOrganizer, request(app).patch(`/api/v1/notificaciones/${propia.id}/leida`));
    expect(res.status).toBe(200);
    expect((await prisma.notification.findUniqueOrThrow({ where: { id: propia.id } })).readAt).not.toBeNull();
  });

  it('/auth/me devuelve solo la cuenta del token, aunque se pidan otros ids', async () => {
    const otro = actors.foreignOrganizer.userId!;
    const res = await as(
      actors.ownOrganizer,
      request(app).get(`/api/v1/auth/me?id=${otro}&userId=${otro}`).set('X-User-Id', otro),
    );
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(actors.ownOrganizer.userId);
  });

  it('cerrar la sesión de una cuenta no revoca la de otra', async () => {
    const primera = await createSession(app);
    const segunda = await createSession(app);
    await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${primera.token}`).expect(200);

    const propia = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${primera.token}`);
    expect(propia.status).toBe(401);
    const ajena = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${segunda.token}`);
    expect(ajena.status).toBe(200);
  });
});

// Operaciones de permiso global: el rol decide, no el torneo
const globalOps = Object.entries(CLASSIFICATION).filter(
  (entry): entry is [string, (typeof CLASSIFICATION)[string] & { permission: Permission }] =>
    entry[1].kind === 'global-permission' && entry[1].permission !== undefined,
);

describe('[RNF11-plan][R-SEG-01][RF-ROL-04] clase global-permission', () => {
  let a: Scenario;
  let actors: Record<ActorKey, Actor>;

  const urlOf = (key: string): string => {
    const path = key.split(' ')[1]!;
    const root = path.split('/')[1];
    const id = root === 'categorias' ? a.categoryId : a.playerIds[0]!;
    return `/api/v1${path.replace(':id', id)}`;
  };

  async function estado() {
    return {
      categorias: await prisma.category.findMany({ orderBy: { id: 'asc' } }),
      jugadores: await prisma.player.findMany({ orderBy: { id: 'asc' } }),
      torneos: await prisma.tournament.count(),
      ratings: await prisma.playerRating.count(),
    };
  }

  beforeAll(async () => {
    await resetDb();
    a = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('la clase cubre las operaciones de catálogo, jugadores, ratings y alta de torneos', () => {
    expect(globalOps.length).toBeGreaterThanOrEqual(7);
  });

  it.each(globalOps.filter(([key]) => key !== 'PATCH /jugadores/:id'))(
    '%s: sin el permiso responde 403 FORBIDDEN y sin token 401, y nada cambia',
    async (key, clase) => {
      const antes = await estado();
      for (const actor of Object.values(actors)) {
        if (actorHas(actor, clase.permission)) continue;
        const method = key.split(' ')[0]!.toLowerCase() as 'post' | 'patch' | 'delete';
        const res = await as(actor, request(app)[method](urlOf(key)).send(method === 'delete' ? undefined : {}));
        if (actor.key === 'anonymous') {
          expect(res.status).toBe(401);
        } else {
          expect(res.status, actor.key).toBe(403);
          expect(res.body.code, actor.key).toBe('FORBIDDEN');
        }
      }
      expect(await estado()).toEqual(antes);
    },
  );

  it('PATCH /jugadores/:id: editar el perfil exige player:manage y editar el rating, rating:update', async () => {
    const antes = await estado();
    const url = `/api/v1/jugadores/${a.playerIds[0]}`;

    for (const actor of Object.values(actors)) {
      const perfil = await as(actor, request(app).patch(url).send({ fullName: 'Nombre Alterado Por Prueba' }));
      if (actor.key === 'anonymous') expect(perfil.status).toBe(401);
      else if (!actorHas(actor, 'player:manage')) {
        expect(perfil.status, `perfil ${actor.key}`).toBe(403);
        expect(perfil.body.code, `perfil ${actor.key}`).toBe('FORBIDDEN');
      }

      const rating = await as(actor, request(app).patch(url).send({ ratingElo: 2999 }));
      if (actor.key === 'anonymous') expect(rating.status).toBe(401);
      else if (!actorHas(actor, 'rating:update')) {
        expect(rating.status, `rating ${actor.key}`).toBe(403);
        expect(rating.body.code, `rating ${actor.key}`).toBe('FORBIDDEN');
      }
    }

    // Solo cambian los datos de quienes sí podían (SUPER_ADMIN y quien tenía cada permiso)
    const despues = await estado();
    expect(despues.jugadores).not.toEqual(antes.jugadores);
  });

  // H-06 (variante de jugadores): el permiso se comprueba antes de buscar el jugador
  it('PATCH /jugadores/:id: sin permiso, un jugador inexistente responde igual que uno existente', async () => {
    const existente = await as(actors.noRole, request(app).patch(`/api/v1/jugadores/${a.playerIds[0]}`).send({ fullName: 'Otro Nombre Prueba' }));
    const inexistente = await as(actors.noRole, request(app).patch(`/api/v1/jugadores/${randomUUID()}`).send({ fullName: 'Otro Nombre Prueba' }));
    expect(existente.status).toBe(403);
    expect(inexistente.status).toBe(existente.status);
    expect(inexistente.body.code).toBe(existente.body.code);
  });
});

// H-03: las respuestas de escritura sobre jugadores no deben entregar datos de contacto a quien no puede leerlos
const PRIVATE_FIELDS = ['email', 'phone', 'birthDate', 'nationalId', 'createdAt'] as const;

describe('[RNF11-plan][R-SEG-10][RNF-04][C-15] datos de contacto en las respuestas de escritura (H-03)', () => {
  let actors: Record<ActorKey, Actor>;

  const conContacto = () =>
    makePlayer({
      email: `contacto-${randomUUID()}@example.com`,
      phone: '6671234567',
      nationalId: `CURP${randomUUID().slice(0, 8)}`,
      birthDate: new Date('2012-04-05T00:00:00.000Z'),
      kFactor: 20,
    });

  beforeAll(async () => {
    await resetDb();
    const a = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Quienes no leen la vista privada pero sí pueden escribir: no deben recibirla de vuelta
  it.each([
    ['RATING_OFFICER', { ratingElo: 1810 }],
    ['ORGANIZER', { clubCode: 'CLUB-1' }],
    ['STATE_ADMIN', { clubCode: 'CLUB-2' }],
    ['MUNICIPAL_ADMIN', { clubCode: 'CLUB-3' }],
  ] as const)('PATCH /jugadores/:id como %s no devuelve datos de contacto', async (role, cambio) => {
    const jugador = await conContacto();
    const res = await as(actors[role], request(app).patch(`/api/v1/jugadores/${jugador.id}`).send(cambio));
    expect(res.status).toBe(200);
    for (const campo of PRIVATE_FIELDS) expect(res.body, campo).not.toHaveProperty(campo);
    expect(JSON.stringify(res.body)).not.toContain(jugador.email!);
  });

  it.each(['ORGANIZER', 'STATE_ADMIN', 'MUNICIPAL_ADMIN'] as const)(
    'DELETE /jugadores/:id como %s no devuelve datos de contacto',
    async (role) => {
      const jugador = await conContacto();
      const res = await as(actors[role], request(app).delete(`/api/v1/jugadores/${jugador.id}`));
      expect(res.status).toBe(200);
      for (const campo of PRIVATE_FIELDS) expect(res.body, campo).not.toHaveProperty(campo);
      expect(JSON.stringify(res.body)).not.toContain(jugador.email!);
    },
  );

  it('quien actualiza ratings ve el factor K que fijó; quien solo edita perfiles, no', async () => {
    const jugador = await conContacto();
    const oficial = await as(actors.RATING_OFFICER, request(app).patch(`/api/v1/jugadores/${jugador.id}`).send({ kFactor: 30 }));
    expect(oficial.status).toBe(200);
    expect(oficial.body.kFactor).toBe(30);

    const organizador = await as(actors.ORGANIZER, request(app).patch(`/api/v1/jugadores/${jugador.id}`).send({ clubCode: 'CLUB-4' }));
    expect(organizador.status).toBe(200);
    expect(organizador.body).not.toHaveProperty('kFactor');
  });

  it.each(['SUPER_ADMIN', 'FEDERATION_ADMIN'] as const)('quien lee la vista privada la sigue recibiendo al editar (%s)', async (role) => {
    const jugador = await conContacto();
    const res = await as(actors[role], request(app).patch(`/api/v1/jugadores/${jugador.id}`).send({ clubCode: 'CLUB-9' }));
    expect(res.status).toBe(200);
    expect(res.body.email).toBe(jugador.email);
    expect(res.body.phone).toBe('6671234567');
  });

  it('GET /jugadores/:id da la vista pública a quien no lee la privada (referencia del criterio)', async () => {
    const jugador = await conContacto();
    const res = await as(actors.ORGANIZER, request(app).get(`/api/v1/jugadores/${jugador.id}`));
    expect(res.status).toBe(200);
    for (const campo of PRIVATE_FIELDS) expect(res.body, campo).not.toHaveProperty(campo);
  });
});

// H-04 (P-81): el historial de resultados es de lectura abierta y expone el id de quien lo cambió, pero ningún dato personal
describe('[RNF11-plan][R-SEG-10][RNF-04] historial de resultados (H-04)', () => {
  let a: Scenario;
  let actors: Record<ActorKey, Actor>;

  beforeAll(async () => {
    await resetDb();
    a = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
    const registrar = await as(
      actors.SUPER_ADMIN,
      request(app).patch(`/api/v1/partidas/${a.gameIds[0]}/resultado`).send({ result: '1-0' }),
    );
    expect(registrar.status).toBe(200);
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('sin token responde 401', async () => {
    const res = await as(actors.anonymous, request(app).get(`/api/v1/partidas/${a.gameIds[0]}/historial-resultados`));
    expect(res.status).toBe(401);
  });

  it('cualquier cuenta autenticada lo lee y solo ve el id de quien registró el resultado', async () => {
    const res = await as(actors.noRole, request(app).get(`/api/v1/partidas/${a.gameIds[0]}/historial-resultados`));
    expect(res.status).toBe(200);
    expect(res.body.data).toHaveLength(1);
    expect(res.body.data[0].changedById).toBe(actors.SUPER_ADMIN.userId);
  });

  it('la respuesta no contiene correo, nombre, teléfono ni hash de nadie', async () => {
    const res = await as(actors.noRole, request(app).get(`/api/v1/partidas/${a.gameIds[0]}/historial-resultados`));
    const texto = JSON.stringify(res.body);
    for (const campo of ['email', 'phone', 'passwordHash', 'fullName', 'refreshToken']) {
      expect(texto, campo).not.toContain(campo);
    }
    const usuario = await prisma.user.findUniqueOrThrow({ where: { id: actors.SUPER_ADMIN.userId! } });
    expect(texto).not.toContain(usuario.email);
  });
});

describe('[RNF11-plan][R-SEG-01][RF-ROL-05] clase federation', () => {
  let a: Scenario;
  let actors: Record<ActorKey, Actor>;
  let administraSoloA: { token: string };

  beforeAll(async () => {
    await resetDb();
    a = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: a.tournamentId, b: b.tournamentId });
    // Un administrador federativo cuyo rol solo alcanza al torneo A: no debe ver la bitácora global
    const sesion = await createSession(app);
    await grantScopedRole(sesion.user.id, 'FEDERATION_ADMIN', 'TOURNAMENT', a.tournamentId);
    administraSoloA = { token: sesion.token };
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each(['/api/v1/audit-logs', '/api/v1/eventos'])('GET %s: solo el ámbito federativo lo alcanza', async (url) => {
    for (const actor of Object.values(actors)) {
      const res = await as(actor, request(app).get(url));
      if (actor.key === 'anonymous') expect(res.status).toBe(401);
      else if (!actorHas(actor, 'audit:read')) {
        expect(res.status, actor.key).toBe(403);
        expect(res.body.code, actor.key).toBe('FORBIDDEN');
      } else {
        expect(res.status, actor.key).toBe(200);
      }
    }
  });

  it.each(['/api/v1/audit-logs', '/api/v1/eventos'])('GET %s: un rol con audit:read solo en un torneo recibe OUT_OF_SCOPE', async (url) => {
    const res = await request(app).get(url).set('Authorization', `Bearer ${administraSoloA.token}`);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('OUT_OF_SCOPE');
  });
});
