import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { prisma, resetDb } from '../helpers/db.js';
import { makePlayer } from '../helpers/factories.js';
import { as, createActors, createScenario, type Actor, type ActorKey, type Scenario } from '../helpers/security.js';
import { VALID_PASSWORD } from '../helpers/auth.js';

// Validación de entradas (R-SEG-03) e inyección (R-SEG-04): tipos, rangos, máximos, estructuras, bytes nulos,
// SQL en consultas, comodines y parámetros repetidos. Nada de esto debe producir un 500.

const app = createApp();

// Ningún error debe mostrar trazas, SQL ni rutas de archivo
const LEAKS = /\bat \S+ \(|node_modules|\.ts:\d+|[A-Z]:\\|\/usr\/|SELECT |INSERT |prisma\.|ZodError/i;

const largo = (n: number) => 'x'.repeat(n);
const SQL = "' OR '1'='1'; DROP TABLE players; --";

interface Caso {
  nombre: string;
  metodo: 'post' | 'patch';
  url: () => string;
  auth: boolean;
  valido: () => object;
  invalidos: Record<string, unknown[]>;
  contar?: () => Promise<number>;
}

describe('[RNF12-plan][R-SEG-03] validación del cuerpo', () => {
  let s: Scenario;
  let actors: Record<ActorKey, Actor>;
  let casos: Caso[];

  beforeAll(async () => {
    await resetDb();
    s = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: s.tournamentId, b: b.tournamentId });
    const [blancas, negras] = [await makePlayer(), await makePlayer()];
    const id = { tournamentId: s.tournamentId };

    casos = [
      {
        nombre: 'POST /auth/register',
        metodo: 'post',
        url: () => '/api/v1/auth/register',
        auth: false,
        valido: () => ({ email: 'valido@example.com', password: VALID_PASSWORD }),
        invalidos: {
          email: ['no-es-correo', 123, null, [], {}, `${largo(250)}@example.com`, ''],
          password: ['corta', 'sinnumeros', '12345678', `${largo(80)}1`, 12345678, null, []],
          fullName: [largo(121), 5, [], ''],
        },
        contar: () => prisma.user.count(),
      },
      {
        nombre: 'POST /auth/login',
        metodo: 'post',
        url: () => '/api/v1/auth/login',
        auth: false,
        valido: () => ({ email: 'valido@example.com', password: VALID_PASSWORD }),
        invalidos: { email: [1, null, [], {}, ''], password: [null, 5, [], {}, '', largo(1025)] },
      },
      {
        nombre: 'POST /auth/refresh-token',
        metodo: 'post',
        url: () => '/api/v1/auth/refresh-token',
        auth: false,
        valido: () => ({ refreshToken: 'a.b' }),
        invalidos: { refreshToken: [1, null, [], {}, ''] },
      },
      {
        nombre: 'POST /torneos',
        metodo: 'post',
        url: () => '/api/v1/torneos',
        auth: true,
        valido: () => ({ name: 'Torneo de validación', startDate: '2026-12-10', endDate: '2026-12-11' }),
        invalidos: {
          name: [123, null, [], {}, '', 'ab', largo(151)],
          startDate: ['2026-13-45', 'no-fecha', 20261210, null, [], {}],
          endDate: ['2026-12-09', '2026-02-30', 5, null],
          roundsPlanned: ['tres', -1, 0, 31, 1.5, 'NaN', [], {}],
          maxPlayers: [1, 10_001, 'cien', 1.5, [], {}],
          description: [largo(2001), 5, [], {}],
          ratingSystem: ['OTRO', 5, [], {}],
          ratingPace: ['LENTO', 5],
        },
        contar: () => prisma.tournament.count(),
      },
      {
        nombre: 'POST /categorias',
        metodo: 'post',
        url: () => '/api/v1/categorias',
        auth: true,
        valido: () => ({ name: 'Categoría válida' }),
        invalidos: {
          name: [1, null, [], {}, 'x', largo(81)],
          defaultCost: [-1, 'caro', 1_000_001, 1.234, [], {}],
          minAge: [-1, 200, 'x', 1.5],
          usesElo: ['si', 1, [], {}],
        },
        contar: () => prisma.category.count(),
      },
      {
        nombre: 'POST /jugadores',
        metodo: 'post',
        url: () => '/api/v1/jugadores',
        auth: true,
        valido: () => ({ fullName: 'Jugador Válido Prueba' }),
        invalidos: {
          fullName: [1, null, [], {}, 'ab', largo(151)],
          email: ['no-es-correo', 123, [], {}],
          birthDate: ['3000-01-01', 'ayer', 5, []],
          sex: ['X', 1, []],
          federation: ['MEXICO', 1, []],
          fideId: [largo(21), [], {}],
        },
        contar: () => prisma.player.count(),
      },
      {
        nombre: 'PATCH /jugadores/:id',
        metodo: 'patch',
        url: () => `/api/v1/jugadores/${s.playerIds[0]}`,
        auth: true,
        valido: () => ({ clubCode: 'CLUB' }),
        invalidos: {
          fullName: [1, 'ab', largo(151), []],
          ratingElo: [-1, 3001, 'alto', 1500.55, [], {}],
          kFactor: [15, 'x', [], {}],
          status: ['BORRADO', 1, []],
          email: ['no-es-correo', 5],
        },
      },
      {
        nombre: 'POST /rondas',
        metodo: 'post',
        url: () => '/api/v1/rondas',
        auth: true,
        valido: () => ({ ...id, number: 3 }),
        invalidos: {
          tournamentId: ['no-uuid', 123, null, SQL, [], {}],
          number: [0, 100, 1.5, 'uno', null, [], {}],
        },
        contar: () => prisma.round.count(),
      },
      {
        nombre: 'POST /emparejamientos',
        metodo: 'post',
        url: () => '/api/v1/emparejamientos',
        auth: true,
        valido: () => ({ ...id, roundNumber: 1, board: 9, whitePlayerId: blancas.id, blackPlayerId: negras.id }),
        invalidos: {
          tournamentId: ['no-uuid', 1, null, SQL],
          roundNumber: [0, 100, 'x', null],
          board: [0, 10_000, 'x', 1.5, null],
          whitePlayerId: ['no-uuid', 1, null, []],
          blackPlayerId: ['no-uuid', 1, []],
        },
        contar: () => prisma.pairing.count(),
      },
      {
        nombre: 'POST /partidas',
        metodo: 'post',
        url: () => '/api/v1/partidas',
        auth: true,
        valido: () => ({ ...id, roundNumber: 1, whitePlayerId: blancas.id, blackPlayerId: negras.id }),
        invalidos: {
          tournamentId: ['no-uuid', 1, null],
          roundNumber: [0, 100, 'x'],
          whitePlayerId: ['no-uuid', null, []],
          pgn: [5, [], {}, largo(20_001)],
          playedAt: ['ayer', 5, []],
        },
        contar: () => prisma.game.count(),
      },
      {
        nombre: 'PATCH /partidas/:id/resultado',
        metodo: 'patch',
        url: () => `/api/v1/partidas/${s.gameIds[0]}/resultado`,
        auth: true,
        valido: () => ({ result: '1-0' }),
        invalidos: {
          result: ['9-9', 5, null, {}, [], 'ganó alguien'],
          version: [0, 1.5, 'x', [], {}],
          reason: [123, largo(501), [], {}],
        },
      },
      {
        nombre: 'POST /torneos/:id/inscripciones',
        metodo: 'post',
        url: () => `/api/v1/torneos/${s.tournamentId}/inscripciones`,
        auth: true,
        valido: () => ({ playerId: blancas.id, categoryId: s.categoryId }),
        invalidos: {
          playerId: ['no-uuid', 1, null, [], SQL],
          categoryId: ['no-uuid', 1, null, [], SQL],
        },
        contar: () => prisma.registration.count(),
      },
    ];
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const enviar = (caso: Caso, cuerpo: object) => {
    const req = request(app)[caso.metodo](caso.url());
    return (caso.auth ? as(actors.SUPER_ADMIN, req) : req).send(cuerpo);
  };

  it('cubre las operaciones de escritura de cada módulo', () => {
    expect(casos.length).toBeGreaterThanOrEqual(11);
  });

  it('cada valor inválido responde 400 VALIDATION_ERROR con el campo, sin eco técnico y sin cambiar nada', async () => {
    const fallos: string[] = [];
    for (const caso of casos) {
      const antes = caso.contar ? await caso.contar() : 0;
      for (const [campo, valores] of Object.entries(caso.invalidos)) {
        for (const valor of valores) {
          const res = await enviar(caso, { ...caso.valido(), [campo]: valor });
          const campos = (res.body.errors ?? []) as Array<{ field: string }>;
          const nombra = campos.some((e) => e.field === campo || e.field.startsWith(`${campo}.`));
          const limpio = !LEAKS.test(JSON.stringify(res.body));
          if (res.status !== 400 || res.body.code !== 'VALIDATION_ERROR' || !nombra || !limpio) {
            fallos.push(`${caso.nombre} ${campo}=${JSON.stringify(valor)?.slice(0, 40)} -> ${res.status} ${res.body.code}`);
          }
        }
      }
      if (caso.contar) expect(await caso.contar(), `${caso.nombre} no debe crear filas`).toBe(antes);
    }
    expect(fallos).toEqual([]);
  });

  it('un cuerpo vacío o con otra estructura responde 400 y nunca 500', async () => {
    const fallos: string[] = [];
    const cuerpos: Array<[string, (req: request.Test) => request.Test]> = [
      ['objeto vacío', (r) => r.send({})],
      ['arreglo', (r) => r.send([])],
      ['arreglo con objetos', (r) => r.send([{ name: 'x' }])],
      ['null', (r) => r.set('Content-Type', 'application/json').send('null')],
      ['texto entre comillas', (r) => r.set('Content-Type', 'application/json').send('"texto"')],
      ['número', (r) => r.set('Content-Type', 'application/json').send('42')],
      ['sin cuerpo', (r) => r],
      ['texto plano', (r) => r.set('Content-Type', 'text/plain').send('name=x')],
      ['formulario', (r) => r.type('form').send('name=x&startDate=2026-12-10')],
    ];
    for (const caso of casos.filter((c) => c.metodo === 'post')) {
      for (const [nombre, aplicar] of cuerpos) {
        const base = request(app)[caso.metodo](caso.url());
        const res = await aplicar(caso.auth ? as(actors.SUPER_ADMIN, base) : base);
        if (res.status !== 400 || LEAKS.test(JSON.stringify(res.body))) {
          fallos.push(`${caso.nombre} (${nombre}) -> ${res.status} ${res.body.code}`);
        }
      }
    }
    expect(fallos).toEqual([]);
  });

  it('__proto__ y constructor en el cuerpo no contaminan el prototipo ni causan 500', async () => {
    const crudo =
      '{"name":"Torneo proto","startDate":"2026-12-10","endDate":"2026-12-11",' +
      '"__proto__":{"isAdmin":true,"polluted":"si"},"constructor":{"prototype":{"polluted":"si"}}}';
    const res = await as(actors.SUPER_ADMIN, request(app).post('/api/v1/torneos')).set('Content-Type', 'application/json').send(crudo);
    expect(res.status).toBeLessThan(500);
    const vacio = {} as Record<string, unknown>;
    expect(vacio['isAdmin']).toBeUndefined();
    expect(vacio['polluted']).toBeUndefined();
    expect(Object.prototype.hasOwnProperty.call(Object.prototype, 'polluted')).toBe(false);

    const registro = await request(app)
      .post('/api/v1/auth/register')
      .set('Content-Type', 'application/json')
      .send(`{"email":"proto@example.com","password":"${VALID_PASSWORD}","__proto__":{"isAdmin":true}}`);
    expect(registro.status).toBeLessThan(500);
    expect(({} as Record<string, unknown>)['isAdmin']).toBeUndefined();
  });

  it('un byte nulo en un texto se rechaza con 400 y nunca con 500', async () => {
    const fallos: string[] = [];
    const nulos: Array<[string, string, object]> = [
      ['POST /torneos name', '/api/v1/torneos', { name: 'Torneo\u0000nulo', startDate: '2026-12-10', endDate: '2026-12-11' }],
      ['POST /torneos venue', '/api/v1/torneos', { name: 'Torneo nulo', venue: 'Sede\u0000', startDate: '2026-12-10', endDate: '2026-12-11' }],
      ['POST /categorias name', '/api/v1/categorias', { name: 'Cat\u0000egoría' }],
      ['POST /jugadores fullName', '/api/v1/jugadores', { fullName: 'Jugador\u0000 Nulo Prueba' }],
      ['POST /jugadores clubCode', '/api/v1/jugadores', { fullName: 'Jugador Nulo Dos', clubCode: 'A\u0000B' }],
    ];
    for (const [nombre, url, cuerpo] of nulos) {
      const res = await as(actors.SUPER_ADMIN, request(app).post(url)).send(cuerpo);
      if (res.status !== 400) fallos.push(`${nombre} -> ${res.status} ${res.body.code}`);
    }
    const registro = await request(app)
      .post('/api/v1/auth/register')
      .send({ email: 'nulo@example.com', password: VALID_PASSWORD, fullName: 'Nombre\u0000Nulo' });
    if (registro.status !== 400) fallos.push(`POST /auth/register fullName -> ${registro.status} ${registro.body.code}`);
    const login = await request(app).post('/api/v1/auth/login').send({ email: 'nulo@example.com', password: 'clave\u0000x' });
    if (login.status >= 500) fallos.push(`POST /auth/login password -> ${login.status}`);
    expect(fallos).toEqual([]);
  });
});

describe('[RNF12-plan][R-SEG-03][R-SEG-04] consultas, inyección e identificadores', () => {
  let s: Scenario;
  let actors: Record<ActorKey, Actor>;

  beforeAll(async () => {
    await resetDb();
    s = await createScenario();
    const b = await createScenario();
    actors = await createActors(app, { a: s.tournamentId, b: b.tournamentId });
    await makePlayer({ fullName: 'Jugador 100% Real', normalizedName: 'jugador 100% real', nameKey: 'jugador 100% real' });
    await makePlayer({ fullName: 'Jugador Con_Guion', normalizedName: 'jugador con_guion', nameKey: 'jugador con_guion' });
    await makePlayer({ fullName: 'Jugador Normal Uno', normalizedName: 'jugador normal uno', nameKey: 'jugador normal uno' });
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  const listados = [
    '/api/v1/torneos',
    '/api/v1/jugadores',
    '/api/v1/categorias',
    '/api/v1/rondas',
    '/api/v1/emparejamientos',
    '/api/v1/partidas',
    '/api/v1/notificaciones',
  ];

  const pedir = (url: string, actor: Actor = actors.SUPER_ADMIN) => as(actor, request(app).get(url));

  it.each(listados)('GET %s: un parámetro repetido responde 422', async (url) => {
    const res = await pedir(`${url}?page=1&page=2`);
    expect(res.status).toBe(422);
    expect(res.body.code).toBe('UNPROCESSABLE_ENTITY');
    expect(res.body.errors.some((e: { field: string }) => e.field === 'page')).toBe(true);
  });

  it.each(listados)('GET %s: paginación inválida responde 422', async (url) => {
    const fallos: string[] = [];
    for (const consulta of ['limit=abc', 'limit=0', 'limit=-1', 'limit=101', 'limit=1e3', 'page=0', 'page=abc', 'page=1.5', 'page=-2']) {
      const res = await pedir(`${url}?${consulta}`);
      if (res.status !== 422) fallos.push(`${consulta} -> ${res.status}`);
    }
    expect(fallos).toEqual([]);
  });

  it.each(['/api/v1/torneos', '/api/v1/jugadores', '/api/v1/categorias', '/api/v1/rondas', '/api/v1/partidas'])(
    'GET %s: sortBy y order fuera de la lista blanca responden 422',
    async (url) => {
      const fallos: string[] = [];
      for (const consulta of [
        'sortBy=password',
        'sortBy=passwordHash',
        `sortBy=${encodeURIComponent('id; DROP TABLE users')}`,
        `sortBy=${encodeURIComponent('(SELECT 1)')}`,
        'sortBy=id&order=up',
        `order=${encodeURIComponent("asc; --")}`,
      ]) {
        const res = await pedir(`${url}?${consulta}`);
        if (res.status !== 422) fallos.push(`${consulta} -> ${res.status}`);
      }
      expect(fallos).toEqual([]);
    },
  );

  it('SQL en q, club y ids no devuelve todo ni cambia las tablas', async () => {
    const jugadores = await prisma.player.count();
    const torneos = await prisma.tournament.count();
    const usuarios = await prisma.user.count();

    for (const url of [
      `/api/v1/jugadores?q=${encodeURIComponent(SQL)}`,
      `/api/v1/jugadores?club=${encodeURIComponent("a'--")}`,
      `/api/v1/jugadores?fideId=${encodeURIComponent(SQL)}`,
      `/api/v1/torneos?q=${encodeURIComponent(SQL)}`,
      `/api/v1/torneos?city=${encodeURIComponent(SQL)}`,
    ]) {
      const res = await pedir(url);
      expect(res.status, url).toBeLessThan(500);
      if (res.status === 200) expect(res.body.data, url).toEqual([]);
    }

    expect(await prisma.player.count()).toBe(jugadores);
    expect(await prisma.tournament.count()).toBe(torneos);
    expect(await prisma.user.count()).toBe(usuarios);
  });

  it('los comodines % y _ de q no actúan como comodín: no devuelven filas que no correspondan', async () => {
    const todos = await pedir('/api/v1/jugadores?limit=100');
    expect(todos.body.data.length).toBeGreaterThan(3);

    for (const comodin of ['%', '_', '%%', '_%_', '%25']) {
      const res = await pedir(`/api/v1/jugadores?q=${encodeURIComponent(comodin)}`);
      expect(res.status, comodin).toBe(200);
      const nombres = res.body.data.map((j: { fullName: string }) => j.fullName);
      expect(nombres, comodin).not.toContain('Jugador Normal Uno');
      expect(res.body.data.length, comodin).toBeLessThan(todos.body.data.length);
    }
  });

  it('un byte nulo en la consulta responde 422 y nunca 500', async () => {
    for (const url of [
      '/api/v1/jugadores?q=%00',
      '/api/v1/torneos?q=a%00b',
      '/api/v1/torneos?city=%00',
      '/api/v1/categorias?page=%00',
      '/api/v1/jugadores?q=%2500',
    ]) {
      const res = await pedir(url);
      expect(res.status, url).toBeLessThan(500);
    }
    for (const url of ['/api/v1/jugadores?q=%00', '/api/v1/torneos?q=a%00b', '/api/v1/torneos?city=%00']) {
      const res = await pedir(url);
      expect(res.status, url).toBe(422);
      expect(res.body.code, url).toBe('UNPROCESSABLE_ENTITY');
    }
  });

  it('un cuerpo anidado a más de 64 niveles responde 400 y nunca 500', async () => {
    const profundo = `${'['.repeat(80)}${']'.repeat(80)}`;
    const res = await as(actors.SUPER_ADMIN, request(app).post('/api/v1/categorias'))
      .set('Content-Type', 'application/json')
      .send(`{"name":"Cat anidada","descripcion":${profundo}}`);
    expect(res.status).toBe(400);
    expect(LEAKS.test(JSON.stringify(res.body))).toBe(false);
  });

  it.each([
    '/api/v1/torneos/1',
    "/api/v1/torneos/1'%20OR%20'1'='1",
    '/api/v1/torneos/%00',
    '/api/v1/torneos/..%2f..%2fetc%2fpasswd',
    '/api/v1/jugadores/%E0%A4%A',
    '/api/v1/rondas/null',
    '/api/v1/partidas/undefined',
    '/api/v1/emparejamientos/%27%3BDROP%20TABLE%20pairings',
  ])('GET %s: un identificador mal formado responde 404 y nunca 500', async (url) => {
    const res = await pedir(url);
    expect(res.status).toBeLessThan(500);
    expect([400, 404]).toContain(res.status);
    expect(LEAKS.test(JSON.stringify(res.body))).toBe(false);
    expect(res.headers['content-type']).toMatch(/^application\/json/);
  });

  it('un identificador con SQL en una ruta de escritura tampoco llega a la base', async () => {
    const torneos = await prisma.tournament.count();
    const res = await as(actors.SUPER_ADMIN, request(app).delete(`/api/v1/torneos/${encodeURIComponent(SQL)}`));
    expect(res.status).toBe(404);
    expect(await prisma.tournament.count()).toBe(torneos);
    expect((await prisma.tournament.findUnique({ where: { id: s.tournamentId } }))?.isActive).toBe(true);
  });
});
