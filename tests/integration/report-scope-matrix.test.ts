import request from 'supertest';
import { afterAll, beforeAll, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { binaryBody } from '../helpers/download.js';
import { seedStandings } from '../helpers/standings.js';

const app = createApp();
const MISSING_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8';
const STATE_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f9';
const MUNICIPALITY_ID = '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7fa';

type Need = 'read' | 'balance';

interface RouteCase {
  name: string;
  need: Need;
  // Dónde va el torneo: en la consulta (reportes) o en la ruta (auxiliares)
  url: (tournamentId?: string) => string;
}

const withQuery = (base: string, ...parts: Array<string | undefined>) => {
  const query = parts.filter((part): part is string => part !== undefined).join('&');
  return `/api/v1${base}${query === '' ? '' : `?${query}`}`;
};
const byQuery = (base: string, extra?: string): RouteCase['url'] => (id) =>
  withQuery(base, id === undefined ? undefined : `torneoId=${id}`, extra);

// Las cinco rutas calificadas (las exportaciones en sus dos variantes de permiso) y las dos auxiliares de un torneo
const ROUTES: RouteCase[] = [
  { name: 'GET /reportes/clasificacion', need: 'read', url: byQuery('/reportes/clasificacion') },
  { name: 'GET /reportes/analitica', need: 'read', url: byQuery('/reportes/analitica') },
  { name: 'GET /reportes/balance', need: 'balance', url: byQuery('/reportes/balance') },
  { name: 'GET /reportes/exportar/excel', need: 'read', url: byQuery('/reportes/exportar/excel') },
  { name: 'GET /reportes/exportar/excel?reporte=balance', need: 'balance', url: byQuery('/reportes/exportar/excel', 'reporte=balance') },
  { name: 'GET /reportes/exportar/pdf', need: 'read', url: byQuery('/reportes/exportar/pdf') },
  { name: 'GET /reportes/exportar/pdf?reporte=balance', need: 'balance', url: byQuery('/reportes/exportar/pdf', 'reporte=balance') },
  { name: 'GET /torneos/:id/clasificacion', need: 'read', url: (id = MISSING_ID) => withQuery(`/torneos/${id}/clasificacion`) },
  { name: 'GET /torneos/:id/desempates', need: 'read', url: (id = MISSING_ID) => withQuery(`/torneos/${id}/desempates`) },
];
const AGGREGATE_ROUTES = ROUTES.filter((route) => !route.name.includes(':id'));

type Session = Awaited<ReturnType<typeof sessionWithRole>>;
interface Actor {
  label: string;
  session: Session;
  // Permisos que su rol concede (ADR-022)
  can: Record<Need, boolean>;
  // Torneos sobre los que tiene ámbito: 'all' (federación), o los suyos
  reach: 'all' | 'own' | 'none';
}

describe('aislamiento por ámbito y permisos de las rutas de reportes (RF27, C-10, C-11, ADR-022)', () => {
  let target: { id: string };
  let other: { id: string };
  const actors: Actor[] = [];

  beforeAll(async () => {
    await resetDb();
    const small = () =>
      seedStandings({ players: ['p1', 'p2'], games: [{ round: 1, white: 'p1', black: 'p2', result: 'WHITE_WINS' }] });
    target = (await small()).tournament;
    other = (await small()).tournament;

    const full = async (label: string, role: string, can: Actor['can']) =>
      actors.push({ label, session: await sessionWithRole(app, role), can, reach: 'all' });
    const scoped = async (
      label: string,
      role: string,
      scope: 'STATE' | 'MUNICIPALITY' | 'TOURNAMENT',
      scopeId: string,
      reach: Actor['reach'],
    ) => {
      const session = await sessionWithRole(app);
      await grantScopedRole(session.user.id, role, scope, scopeId);
      actors.push({ label, session, can: { read: true, balance: true }, reach });
    };

    await full('SUPER_ADMIN', 'SUPER_ADMIN', { read: true, balance: true });
    await full('FEDERATION_ADMIN', 'FEDERATION_ADMIN', { read: true, balance: true });
    await scoped('STATE_ADMIN', 'STATE_ADMIN', 'STATE', STATE_ID, 'none');
    await scoped('MUNICIPAL_ADMIN', 'MUNICIPAL_ADMIN', 'MUNICIPALITY', MUNICIPALITY_ID, 'none');
    await scoped('ORGANIZER propio', 'ORGANIZER', 'TOURNAMENT', target.id, 'own');
    await scoped('ORGANIZER ajeno', 'ORGANIZER', 'TOURNAMENT', other.id, 'none');
    await full('TREASURER', 'TREASURER', { read: false, balance: true });
    for (const role of ['CHIEF_ARBITER', 'ARBITER', 'RATING_OFFICER', 'PLAYER']) {
      await full(role, role, { read: false, balance: false });
    }
    actors.push({ label: 'sin rol', session: await sessionWithRole(app), can: { read: false, balance: false }, reach: 'none' });
  }, 120_000);

  afterAll(async () => {
    await prisma.$disconnect();
  });

  // El cuerpo llega como Buffer (también el JSON de los errores): se lee el estado y, en los errores, el código
  const call = async (token: string | null, url: string) => {
    const req = request(app).get(url);
    const res = await (token === null ? req : req.set(...bearer(token))).buffer(true).parse(binaryBody);
    const code = res.status >= 400 ? (JSON.parse(res.body.toString('utf8')) as { code: string }).code : null;
    return { status: res.status, code };
  };
  const json = async (token: string, url: string) => (await request(app).get(url).set(...bearer(token)).expect(200)).body;

  it('401 sin token en todas las rutas', async () => {
    for (const route of ROUTES) {
      expect(await call(null, route.url(target.id)), route.name).toMatchObject({ status: 401 });
    }
  });

  it('sin torneo: 200 con el permiso del reporte y 403 FORBIDDEN sin él', async () => {
    for (const actor of actors) {
      for (const route of AGGREGATE_ROUTES) {
        const expected = actor.can[route.need] ? { status: 200 } : { status: 403, code: 'FORBIDDEN' };
        expect(await call(actor.session.token, route.url()), `${actor.label} · ${route.name}`).toMatchObject(expected);
      }
    }
  });

  it('con un torneo existente: 200 con ámbito, 403 OUT_OF_SCOPE sin él y 403 FORBIDDEN sin permiso', async () => {
    for (const actor of actors) {
      for (const route of ROUTES) {
        let expected: { status: number; code?: string };
        if (!actor.can[route.need]) expected = { status: 403, code: 'FORBIDDEN' };
        else if (actor.reach === 'none') expected = { status: 403, code: 'OUT_OF_SCOPE' };
        else expected = { status: 200 };
        // Quien tiene ámbito sobre el torneo objetivo (federación o el organizador propio)
        expect(await call(actor.session.token, route.url(target.id)), `${actor.label} · ${route.name}`).toMatchObject(expected);
      }
    }
  });

  it('un torneo inexistente responde 404 antes que 403 de ámbito; sin permiso sigue siendo 403 FORBIDDEN', async () => {
    for (const actor of actors) {
      for (const route of ROUTES) {
        const expected = actor.can[route.need] ? { status: 404 } : { status: 403, code: 'FORBIDDEN' };
        expect(await call(actor.session.token, route.url(MISSING_ID)), `${actor.label} · ${route.name}`).toMatchObject(expected);
      }
    }
  });

  it('un identificador mal formado en la ruta de un torneo responde 404', async () => {
    const admin = actors.find((actor) => actor.label === 'FEDERATION_ADMIN')!;

    for (const route of ROUTES.filter((candidate) => candidate.name.includes(':id'))) {
      expect(await call(admin.session.token, route.url('no-es-un-uuid')), route.name).toMatchObject({ status: 404 });
    }
  });

  describe('el agregado solo incluye torneos del alcance (comprobado por identificadores)', () => {
    const find = (label: string) => actors.find((actor) => actor.label === label)!.session.token;
    const standingsIds = async (token: string) =>
      ((await json(token, '/api/v1/reportes/clasificacion?limit=100')).data as Array<{ tournament: { id: string } }>).map(
        (entry) => entry.tournament.id,
      );
    const balanceIds = async (token: string) =>
      ((await json(token, '/api/v1/reportes/balance')).tournaments as Array<{ tournamentId: string }>).map((row) => row.tournamentId);

    it('la federación ve los dos torneos', async () => {
      expect((await standingsIds(find('FEDERATION_ADMIN'))).sort()).toEqual([target.id, other.id].sort());
      expect((await balanceIds(find('SUPER_ADMIN'))).sort()).toEqual([target.id, other.id].sort());
    });

    it('el organizador propio solo ve el suyo y el ajeno solo el de él', async () => {
      expect(await standingsIds(find('ORGANIZER propio'))).toEqual([target.id]);
      expect(await balanceIds(find('ORGANIZER propio'))).toEqual([target.id]);
      expect(await standingsIds(find('ORGANIZER ajeno'))).toEqual([other.id]);
      expect(await balanceIds(find('ORGANIZER ajeno'))).toEqual([other.id]);
      expect((await json(find('ORGANIZER propio'), '/api/v1/reportes/analitica')).tournaments).toBe(1);
    });

    it('con un ámbito estatal o municipal sin torneos alcanzables el agregado va vacío', async () => {
      for (const label of ['STATE_ADMIN', 'MUNICIPAL_ADMIN']) {
        expect(await standingsIds(find(label)), label).toEqual([]);
        expect(await balanceIds(find(label)), label).toEqual([]);
        expect((await json(find(label), '/api/v1/reportes/analitica')).tournaments, label).toBe(0);
      }
    });

    it('la tesorería ve el balance de toda la federación', async () => {
      expect((await balanceIds(find('TREASURER'))).sort()).toEqual([target.id, other.id].sort());
    });
  });
});
