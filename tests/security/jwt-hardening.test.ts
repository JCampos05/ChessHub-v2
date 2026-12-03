import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { createSession } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { forgeTokens } from '../helpers/security.js';

// Endurecimiento de tokens (R-SEG-05): solo HS256 firmado con el secreto y ligado a una sesión vigente.

const app = createApp();

type Sesion = { token: string; refreshToken: string; user: { id: string }; sessionId: string };

async function nuevaSesion(): Promise<Sesion> {
  const sesion = await createSession(app);
  const fila = await prisma.session.findFirstOrThrow({ where: { userId: sesion.user.id }, orderBy: { createdAt: 'desc' } });
  return { token: sesion.token, refreshToken: sesion.refreshToken, user: sesion.user, sessionId: fila.id };
}

const me = (token: string) => request(app).get('/api/v1/auth/me').set('Authorization', `Bearer ${token}`);

describe('[RNF13-plan][R-SEG-05][RF-ACC-10] tokens falsificados', () => {
  let propia: Sesion;
  let ajena: Sesion;

  beforeAll(async () => {
    await resetDb();
    propia = await nuevaSesion();
    ajena = await nuevaSesion();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // Cada falsificación y el código de motivo que debe recibir
  const ESPERADOS: Record<string, string> = {
    firmaAlterada: 'TOKEN_INVALID',
    firmaCorrupta: 'TOKEN_INVALID',
    sinFirma: 'TOKEN_INVALID',
    algNone: 'TOKEN_INVALID',
    hs512: 'TOKEN_INVALID',
    rs256: 'TOKEN_INVALID',
    otroSecreto: 'TOKEN_INVALID',
    expirado: 'TOKEN_EXPIRED',
    sinSid: 'TOKEN_INVALID',
    sinSub: 'TOKEN_INVALID',
    sidNoUuid: 'TOKEN_INVALID',
    sidInexistente: 'SESSION_NOT_FOUND',
    sidAjeno: 'SESSION_NOT_FOUND',
  };

  const falsos = () =>
    forgeTokens({
      userId: propia.user.id,
      sessionId: propia.sessionId,
      foreignSessionId: ajena.sessionId,
      validToken: propia.token,
    });

  it('el token legítimo funciona (referencia)', async () => {
    const res = await me(propia.token);
    expect(res.status).toBe(200);
    expect(res.body.id).toBe(propia.user.id);
  });

  it('el ayudante fabrica exactamente las falsificaciones que se esperan', () => {
    expect(Object.keys(falsos()).sort()).toEqual(Object.keys(ESPERADOS).sort());
  });

  it.each(Object.entries(ESPERADOS))('%s responde 401 %s en /auth/me', async (nombre, codigo) => {
    const res = await me(falsos()[nombre]!);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe(codigo);
    expect(res.body.status).toBe('error');
  });

  it.each(Object.entries(ESPERADOS))('%s responde 401 %s también en una ruta de datos', async (nombre, codigo) => {
    const res = await request(app).get('/api/v1/torneos').set('Authorization', `Bearer ${falsos()[nombre]!}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe(codigo);
  });

  it('un sid ajeno no da acceso a la sesión de otra cuenta', async () => {
    const res = await me(falsos()['sidAjeno']!);
    expect(res.status).toBe(401);
    expect(JSON.stringify(res.body)).not.toContain(ajena.user.id);
  });

  it('un token de acceso no sirve como refresh token y viceversa', async () => {
    const comoRefresh = await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken: propia.token });
    expect(comoRefresh.status).toBe(401);
    expect(comoRefresh.body.code).toBe('REFRESH_TOKEN_INVALID');

    const comoAcceso = await me(propia.refreshToken);
    expect(comoAcceso.status).toBe(401);
    expect(comoAcceso.body.code).toBe('TOKEN_INVALID');
  });
});

describe('[RNF13-plan][R-SEG-05][RF-ACC-07][RF-ACC-10] cabecera Authorization', () => {
  let sesion: Sesion;

  beforeAll(async () => {
    await resetDb();
    sesion = await nuevaSesion();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('sin cabecera responde 401 TOKEN_MISSING', async () => {
    const res = await request(app).get('/api/v1/auth/me');
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_MISSING');
  });

  it.each([
    ['Bearer', 'solo el esquema'],
    ['Basic dXNlcjpwYXNz', 'otro esquema'],
    ['Token abc', 'esquema inventado'],
    ['abc.def.ghi', 'sin esquema'],
    ['Bearer    ', 'esquema sin token'],
    ['Bearer null', 'texto null'],
    ['Bearer undefined', 'texto undefined'],
    ["Bearer ' OR '1'='1", 'SQL como token'],
  ])('«%s» (%s) responde 401 TOKEN_INVALID', async (valor) => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', valor);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALID');
  });

  it('un doble espacio entre el esquema y el token se rechaza', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `Bearer  ${sesion.token}`);
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALID');
  });

  it('el esquema se reconoce sin distinguir mayúsculas', async () => {
    const res = await request(app).get('/api/v1/auth/me').set('Authorization', `bearer ${sesion.token}`);
    expect(res.status).toBe(200);
  });

  it('un token muy largo responde 401 y nunca 500', async () => {
    const res = await me('a'.repeat(12_000));
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('TOKEN_INVALID');
  });

  it('el token solo se acepta en la cabecera: ni la consulta ni las cookies cuentan', async () => {
    const porConsulta = await request(app).get(`/api/v1/auth/me?access_token=${sesion.token}&token=${sesion.token}`);
    expect(porConsulta.status).toBe(401);
    expect(porConsulta.body.code).toBe('TOKEN_MISSING');

    const porCookie = await request(app).get('/api/v1/auth/me').set('Cookie', `token=${sesion.token}; accessToken=${sesion.token}`);
    expect(porCookie.status).toBe(401);
    expect(porCookie.body.code).toBe('TOKEN_MISSING');
  });
});

describe('[RNF13-plan][R-SEG-05][RF-ACC-07][RF-ACC-10][C-14] estado de la sesión', () => {
  beforeAll(async () => {
    await resetDb();
  });

  afterAll(async () => {
    await prisma.$disconnect();
  });

  it('tras cerrar sesión el mismo token responde 401 SESSION_REVOKED de inmediato', async () => {
    const sesion = await nuevaSesion();
    expect((await me(sesion.token)).status).toBe(200);

    const cierre = await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${sesion.token}`);
    expect(cierre.status).toBe(200);

    const despues = await me(sesion.token);
    expect(despues.status).toBe(401);
    expect(despues.body.code).toBe('SESSION_REVOKED');

    const repetido = await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${sesion.token}`);
    expect(repetido.status).toBe(401);
    expect(repetido.body.code).toBe('SESSION_REVOKED');
  });

  it('tras cerrar sesión el refresh token tampoco sirve', async () => {
    const sesion = await nuevaSesion();
    await request(app).post('/api/v1/auth/logout').set('Authorization', `Bearer ${sesion.token}`).expect(200);

    const res = await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken: sesion.refreshToken });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('REFRESH_TOKEN_INVALID');
  });

  it('una sesión vencida responde 401 SESSION_EXPIRED, por inactividad o por vigencia absoluta', async () => {
    const porInactividad = await nuevaSesion();
    await prisma.session.update({ where: { id: porInactividad.sessionId }, data: { expiresAt: new Date(Date.now() - 1000) } });
    const primera = await me(porInactividad.token);
    expect(primera.status).toBe(401);
    expect(primera.body.code).toBe('SESSION_EXPIRED');

    const absoluta = await nuevaSesion();
    await prisma.session.update({ where: { id: absoluta.sessionId }, data: { absoluteExpiresAt: new Date(Date.now() - 1000) } });
    const segunda = await me(absoluta.token);
    expect(segunda.status).toBe(401);
    expect(segunda.body.code).toBe('SESSION_EXPIRED');
  });

  it('una cuenta desactivada con token vigente responde 403 ACCOUNT_DISABLED', async () => {
    const sesion = await nuevaSesion();
    await prisma.user.update({ where: { id: sesion.user.id }, data: { isActive: false } });

    const res = await me(sesion.token);
    expect(res.status).toBe(403);
    expect(res.body.code).toBe('ACCOUNT_DISABLED');
  });

  it('una cuenta desactivada tampoco renueva: el refresh responde 401 y la sesión queda revocada', async () => {
    const sesion = await nuevaSesion();
    await prisma.user.update({ where: { id: sesion.user.id }, data: { isActive: false } });

    const res = await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken: sesion.refreshToken });
    expect(res.status).toBe(401);
    expect(res.body.code).toBe('REFRESH_TOKEN_INVALID');
    const fila = await prisma.session.findUniqueOrThrow({ where: { id: sesion.sessionId } });
    expect(fila.revokedAt).not.toBeNull();
    expect(fila.revokedReason).toBe('USER_INACTIVE');
  });

  it('reusar un refresh token ya canjeado revoca la sesión y el token de acceso deja de servir', async () => {
    const sesion = await nuevaSesion();
    const canje = await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken: sesion.refreshToken });
    expect(canje.status).toBe(200);
    expect(canje.body.refreshToken).not.toBe(sesion.refreshToken);

    const reuso = await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken: sesion.refreshToken });
    expect(reuso.status).toBe(401);
    expect(reuso.body.code).toBe('REFRESH_TOKEN_INVALID');

    const acceso = await me(sesion.token);
    expect(acceso.status).toBe(401);
    expect(acceso.body.code).toBe('SESSION_REVOKED');
    const nuevo = await me(canje.body.accessToken);
    expect(nuevo.status).toBe(401);
    expect(nuevo.body.code).toBe('SESSION_REVOKED');
  });

  it('un refresh token mal formado o con sesión inexistente responde 401 y nunca 500', async () => {
    const aleatorio = '0192f7b8-6d3e-7c1a-9b2f-3a4c5d6e7f80.secreto';
    for (const refreshToken of ['sin-punto', '.', 'a.', '.b', "' OR 1=1 --.x", aleatorio, 'a'.repeat(5000)]) {
      const res = await request(app).post('/api/v1/auth/refresh-token').send({ refreshToken });
      expect(res.status, refreshToken.slice(0, 20)).toBe(401);
      expect(res.body.code, refreshToken.slice(0, 20)).toBe('REFRESH_TOKEN_INVALID');
    }
  });
});
