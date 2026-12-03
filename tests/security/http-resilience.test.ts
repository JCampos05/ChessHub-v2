import { Writable } from 'node:stream';
import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, loginUser, registerUser, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { withDatabaseFault } from '../helpers/fault.js';
import { makePlayer } from '../helpers/factories.js';

// Auditoría de resiliencia HTTP: cabeceras, tamaño de carga, formato de error y fugas.

// Todo lo que el servidor registra en esta suite se captura en memoria, con la misma redacción que el registro real
const captura = vi.hoisted(() => ({ lineas: [] as string[] }));
vi.mock('../../src/lib/logger.js', async () => {
  const { pino } = await import('pino');
  const real = await vi.importActual<typeof import('../../src/lib/logger.js')>('../../src/lib/logger.js');
  const destino = new Writable({
    write(chunk: Buffer | string, _encoding, done) {
      captura.lineas.push(String(chunk));
      done();
    },
  });
  return { ...real, logger: pino({ level: 'trace', redact: real.logRedaction }, destino) };
});

const app = createApp();

type Probe = { nombre: string; enviar: () => request.Test };

// Una ruta pública, una protegida, una inexistente y un error de validación
const SONDAS: Probe[] = [
  { nombre: 'pública', enviar: () => request(app).get('/api/v1/health') },
  { nombre: 'protegida sin token', enviar: () => request(app).get('/api/v1/auth/me') },
  { nombre: 'inexistente', enviar: () => request(app).get('/api/v1/no-existe') },
  { nombre: 'validación', enviar: () => request(app).post('/api/v1/auth/register').send({}) },
];

describe('[RNF12-plan][R-SEG-09] cabeceras de seguridad', () => {
  afterAll(async () => {
    await prisma.$disconnect();
  });

  it.each(SONDAS)('la ruta $nombre lleva X-Content-Type-Options: nosniff', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['x-content-type-options']).toBe('nosniff');
  });

  it.each(SONDAS)('la ruta $nombre lleva X-Frame-Options: DENY', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['x-frame-options']).toBe('DENY');
  });

  it.each(SONDAS)('la ruta $nombre no anuncia X-Powered-By', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['x-powered-by']).toBeUndefined();
  });

  it.each(SONDAS)('la ruta $nombre incluye Strict-Transport-Security', async ({ enviar }) => {
    const res = await enviar();
    expect(res.headers['strict-transport-security']).toBeDefined();
  });

  it('los errores se entregan como application/json', async () => {
    for (const sonda of SONDAS.filter((s) => s.nombre !== 'pública')) {
      const res = await sonda.enviar();
      expect(res.headers['content-type'], sonda.nombre).toMatch(/^application\/json/);
    }
  });

  it('la documentación también lleva DENY y conserva su política de contenido propia', async () => {
    const res = await request(app).get('/api/docs').set('Accept', 'text/html');
    expect(res.status).toBe(200);
    expect(res.headers['x-frame-options']).toBe('DENY');
    expect(res.headers['content-security-policy']).toContain("script-src 'self'");
  });
});

// Todo error, venga de donde venga, usa el mismo formato
function esFormatoDeError(res: request.Response): void {
  expect(res.headers['content-type']).toMatch(/^application\/json/);
  expect(res.body.status).toBe('error');
  expect(res.body.statusCode).toBe(res.status);
  expect(typeof res.body.code).toBe('string');
  expect(res.body.code.length).toBeGreaterThan(0);
  expect(typeof res.body.message).toBe('string');
  expect(res.body.message.length).toBeGreaterThan(0);
}

const enviarCrudo = (cuerpo: string | Buffer, tipo = 'application/json') =>
  request(app).post('/api/v1/auth/login').set('Content-Type', tipo).send(cuerpo);

describe('[RNF12-plan][R-SEG-08][RNF-06] cuerpo y métodos', () => {
  it('un JSON mal formado responde 400 MALFORMED_JSON', async () => {
    for (const cuerpo of ['{"email": ', '{bad', '[1,2', '{"a":1}}', "{'email':'x'}", '']) {
      const res = await enviarCrudo(cuerpo);
      // Un cuerpo vacío con tipo JSON lo toma Express como «sin cuerpo»: lo rechaza la validación, no el analizador
      expect(res.status, cuerpo).toBe(400);
      expect(res.body.code, cuerpo).toMatch(/^(MALFORMED_JSON|VALIDATION_ERROR)$/);
      esFormatoDeError(res);
    }
    expect((await enviarCrudo('{bad')).body.code).toBe('MALFORMED_JSON');
  });

  it('un cuerpo de 2 MB responde 413 PAYLOAD_TOO_LARGE', async () => {
    const res = await enviarCrudo(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(2 * 1024 * 1024) }));
    expect(res.status).toBe(413);
    expect(res.body.code).toBe('PAYLOAD_TOO_LARGE');
    esFormatoDeError(res);
  });

  it('un cuerpo de 101 KB responde 413 y uno de 90 KB llega a la validación', async () => {
    const grande = await enviarCrudo(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(101 * 1024) }));
    expect(grande.status).toBe(413);
    expect(grande.body.code).toBe('PAYLOAD_TOO_LARGE');

    const aceptable = await enviarCrudo(JSON.stringify({ email: 'a@b.co', password: 'x'.repeat(90 * 1024) }));
    expect(aceptable.status).not.toBe(413);
    expect(aceptable.status).toBeLessThan(500);
  });

  it('un cuerpo grande se rechaza también en rutas protegidas, antes de autenticar', async () => {
    const res = await request(app)
      .post('/api/v1/torneos')
      .set('Content-Type', 'application/json')
      .send(JSON.stringify({ name: 'x'.repeat(200 * 1024) }));
    expect(res.status).toBe(413);
    esFormatoDeError(res);
  });

  it.each([
    ['text/plain', 'hola mundo'],
    ['application/x-www-form-urlencoded', 'email=a%40b.co&password=Clave12345'],
    ['application/xml', '<login><email>a@b.co</email></login>'],
    ['multipart/form-data; boundary=x', '--x\r\nContent-Disposition: form-data; name="email"\r\n\r\na@b.co\r\n--x--'],
  ])('un cuerpo con Content-Type %s responde 400 con el formato de error y nunca 500', async (tipo, cuerpo) => {
    const res = await enviarCrudo(cuerpo, tipo);
    expect(res.status).toBe(400);
    expect(res.body.code).toBe('VALIDATION_ERROR');
    esFormatoDeError(res);
  });

  it.each([
    ['put', '/api/v1/auth/login'],
    ['delete', '/api/v1/auth/login'],
    ['patch', '/api/v1/auth/register'],
    ['post', '/api/v1/health'],
    ['delete', '/api/v1/auth/me'],
  ] as const)('el método %s en %s responde 404 con el formato de error', async (metodo, ruta) => {
    const res = await request(app)[metodo](ruta).send({});
    expect(res.status).toBe(404);
    expect(res.body.code).toBe('NOT_FOUND');
    esFormatoDeError(res);
  });

  it('en un prefijo protegido, sin token no se revela si el método existe; con token responde 404', async () => {
    const sinToken = await request(app).put('/api/v1/torneos').send({});
    expect(sinToken.status).toBe(401);
    expect(sinToken.body.code).toBe('TOKEN_MISSING');
    esFormatoDeError(sinToken);

    const { token } = await sessionWithRole(app);
    const conToken = await request(app).put('/api/v1/torneos').set(...bearer(token)).send({});
    expect(conToken.status).toBe(404);
    expect(conToken.body.code).toBe('NOT_FOUND');
    esFormatoDeError(conToken);
  });

  it('un método inventado no provoca 500', async () => {
    const res = await request(app).trace('/api/v1/health');
    expect(res.status).toBeLessThan(500);
  });

  it('ninguna respuesta de error de una batería de peticiones rompe el formato ni es 5xx', async () => {
    const baterias: request.Test[] = [
      request(app).get('/api/v1/no-existe'),
      request(app).get('/api/v1/auth/me'),
      request(app).post('/api/v1/auth/login').send({}),
      request(app).post('/api/v1/auth/login').send({ email: 'x', password: 'y' }),
      request(app).post('/api/v1/auth/register').send({ email: 'a@b.co' }),
      request(app).post('/api/v1/auth/refresh-token').send({ refreshToken: 'x' }),
      request(app).get('/api/v1/torneos/no-es-uuid'),
      request(app).get('/api/v1/torneos'),
      enviarCrudo('{bad'),
      enviarCrudo(JSON.stringify({ x: 'x'.repeat(200 * 1024) })),
    ];
    for (const peticion of baterias) {
      const res = await peticion;
      expect(res.status).toBeGreaterThanOrEqual(400);
      expect(res.status).toBeLessThan(500);
      esFormatoDeError(res);
    }
  });
});

describe('[RNF-05][R-SEG-08][R-SEG-10] errores sin fugas', () => {
  const CLAVE = 'Sembrada-Zx81#qP';
  // Las respuestas que entregan tokens (acceso y renovación) llevan por contrato el refresh token, y con él el sid;
  // el resto de las respuestas no debe llevar ninguno de los dos
  const respuestas: string[] = [];
  const emisoras: string[] = [];
  const serializar = (res: request.Response) => JSON.stringify({ headers: res.headers, body: res.body });
  const guardar = (res: request.Response) => {
    respuestas.push(serializar(res));
    return res;
  };
  const guardarEmisora = (res: request.Response) => {
    emisoras.push(serializar(res));
    return res;
  };
  const secretoDe = (token: string) => token.split('.').slice(1).join('.');

  let correo: string;
  let hash: string;
  let refreshToken: string;
  let secretoRefresh: string;
  let secretoRenovado: string;
  let sid: string;
  let error500: request.Response;

  beforeAll(async () => {
    await resetDb();
    captura.lineas.length = 0;

    // Una cuenta con datos sembrados que no deben salir nunca: contraseña, hash, refresh token y sid
    const alta = await registerUser(app, undefined, CLAVE);
    correo = alta.email;
    guardar(alta.res);
    const acceso = guardarEmisora(await loginUser(app, correo, CLAVE));
    refreshToken = acceso.body.refreshToken;
    secretoRefresh = secretoDe(refreshToken);
    const usuario = await prisma.user.findUniqueOrThrow({ where: { email: correo } });
    hash = usuario.passwordHash;
    sid = (await prisma.session.findFirstOrThrow({ where: { userId: usuario.id } })).id;

    guardar(await loginUser(app, correo, 'Incorrecta-1'));
    guardar(await request(app).get('/api/v1/auth/me').set(...bearer(acceso.body.token)));
    const renovado = guardarEmisora(await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken }));
    secretoRenovado = secretoDe(renovado.body.refreshToken);
    guardar(await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken }));
    guardar(await request(app).post('/api/v1/auth/logout').set(...bearer(renovado.body.accessToken)));

    // Un 500 real: la base rechaza el alta de la cuenta mientras llega la contraseña sembrada
    error500 = guardar(
      await withDatabaseFault({ table: 'users', operation: 'INSERT' }, () =>
        request(app).post('/api/v1/auth/register').send({ email: `fallo-${Date.now()}@example.com`, password: CLAVE, fullName: 'Persona de Prueba' }),
      ),
    );
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('el 500 devuelve un mensaje genérico con el id de petición y el formato de error', () => {
    expect(error500.status).toBe(500);
    expect(error500.body.code).toBe('INTERNAL_ERROR');
    esFormatoDeError(error500);
    expect(error500.body.message).toContain(String(error500.headers['x-request-id']));
    expect(error500.body.message).toContain('Ocurrió un error interno');
  });

  it('el 500 no incluye traza, SQL, rutas del servidor ni nombres internos', () => {
    const texto = JSON.stringify(error500.body);
    expect(Object.keys(error500.body).sort()).toEqual(['code', 'message', 'status', 'statusCode']);
    for (const fragmento of ['fallo forzado', 'INSERT', 'SELECT', 'prisma', 'Prisma', 'node_modules', 'at ', 'src/', 'src\\', 'D:\\', '.ts:', 'users', 'trigger']) {
      expect(texto, fragmento).not.toContain(fragmento);
    }
  });

  it('ninguna respuesta de la secuencia contiene la contraseña ni el hash', () => {
    const todo = [...respuestas, ...emisoras].join('\n');
    expect(todo).not.toContain(CLAVE);
    expect(todo).not.toContain(hash);
  });

  it('fuera de las respuestas que entregan tokens no aparece el refresh token ni el sid', () => {
    const todo = respuestas.join('\n');
    expect(todo).not.toContain(secretoRefresh);
    expect(todo).not.toContain(secretoRenovado);
    expect(todo).not.toContain(sid);
  });

  it('la renovación entrega un secreto nuevo y no repite el anterior', () => {
    expect(secretoRenovado).not.toBe(secretoRefresh);
    expect(emisoras[1]).not.toContain(secretoRefresh);
  });

  it('ninguna línea de registro capturada contiene la contraseña, el hash, el secreto del refresh token ni el sid', () => {
    expect(captura.lineas.length).toBeGreaterThan(0);
    const todo = captura.lineas.join('');
    expect(todo).not.toContain(CLAVE);
    expect(todo).not.toContain(hash);
    expect(todo).not.toContain(secretoRefresh);
    expect(todo).not.toContain(secretoRenovado);
    expect(todo).not.toContain(sid);
  });

  it('el fallo interno sí queda registrado con el id de petición para poder rastrearlo', () => {
    const id = String(error500.headers['x-request-id']);
    const linea = captura.lineas.find((l) => l.includes('Error no controlado'));
    expect(linea).toBeDefined();
    expect(linea).toContain(id);
  });

  it('los datos de contacto de un jugador no salen a quien no tiene permiso para verlos', async () => {
    const jugador = await makePlayer({ email: 'privado.contacto@example.org', phone: '6671234567' });
    const sinRol = await sessionWithRole(app);

    const detalle = await request(app).get(`/api/v1/players/${jugador.id}`).set(...bearer(sinRol.token));
    const lista = await request(app).get('/api/v1/players?limit=100').set(...bearer(sinRol.token));
    const publico = await request(app).get(`/api/v1/players/${jugador.id}`);

    for (const res of [detalle, lista, publico]) {
      expect(res.status).toBeLessThan(500);
      const texto = JSON.stringify(res.body);
      expect(texto).not.toContain('6671234567');
      expect(texto).not.toContain('privado.contacto@example.org');
    }
  });
});
