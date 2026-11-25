import request from 'supertest';
import { afterAll, beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../../src/app.js';
import { bearer, grantScopedRole, sessionWithRole } from '../helpers/auth.js';
import { prisma, resetDb } from '../helpers/db.js';
import { GOLDEN_GAMES, GOLDEN_PLAYERS, seedStandings } from '../helpers/standings.js';

const app = createApp();

interface Preview {
  tournament: { id: string; name: string; city: string | null; startDate: string; endDate: string; status: string };
  podium: Array<{ position: number; points: number; player: { id: string; fullName: string } }>;
}

describe('clasificación global de los torneos del alcance (RF27, RF28)', () => {
  beforeEach(resetDb);
  afterAll(async () => {
    await prisma.$disconnect();
  });

  const tournamentOn = (startDate: string, extra: Parameters<typeof seedStandings>[0]['tournament'] = {}) =>
    seedStandings({
      players: GOLDEN_PLAYERS,
      games: GOLDEN_GAMES,
      tournament: { startDate: new Date(`${startDate}T00:00:00.000Z`), endDate: new Date(`${startDate}T00:00:00.000Z`), ...extra },
    });

  const global = (token: string, query = '') => request(app).get(`/api/v1/reportes/clasificacion${query}`).set(...bearer(token));
  const previews = (body: { data: Preview[] }) => body.data;

  it('[RF27] sin parámetros responde 200 y cada torneo trae sus tres primeros lugares', async () => {
    const { tournament, ids } = await tournamentOn('2026-06-01', { name: 'Abierto de Junio', city: 'Los Mochis' });
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await global(token).expect(200);

    expect(res.body.meta).toEqual({ page: 1, limit: 20, total: 1, totalPages: 1 });
    expect(previews(res.body)).toHaveLength(1);
    const [preview] = previews(res.body);
    expect(preview!.tournament).toMatchObject({
      id: tournament.id,
      name: 'Abierto de Junio',
      city: 'Los Mochis',
      startDate: '2026-06-01',
      status: 'IN_PROGRESS',
    });
    expect(preview!.podium.map((row) => [row.player.id, row.position, row.points])).toEqual([
      [ids.p6, 1, 2.5],
      [ids.p1, 2, 2],
      [ids.p4, 3, 2],
    ]);
  });

  it('[RF27] sin torneos responde 200 con la lista vacía y la paginación correcta', async () => {
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await global(token).expect(200);

    expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } });
  });

  it('[P-63] el orden es la fecha de inicio descendente y, a igualdad, el identificador', async () => {
    const old = await tournamentOn('2026-03-01');
    const first = await tournamentOn('2026-09-01');
    const second = await tournamentOn('2026-09-01');
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await global(token).expect(200);

    const sameDay = [first.tournament.id, second.tournament.id].sort();
    expect(previews(res.body).map((row) => row.tournament.id)).toEqual([...sameDay, old.tournament.id]);
  });

  it('pagina la lista de torneos', async () => {
    await tournamentOn('2026-03-01');
    await tournamentOn('2026-06-01');
    const last = await tournamentOn('2026-09-01');
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const first = await global(token, '?limit=2').expect(200);
    const second = await global(token, '?limit=2&page=2').expect(200);

    expect(previews(first.body)).toHaveLength(2);
    expect(previews(first.body)[0]!.tournament.id).toBe(last.tournament.id);
    expect(previews(second.body)).toHaveLength(1);
    expect(first.body.meta).toEqual({ page: 1, limit: 2, total: 3, totalPages: 2 });
  });

  describe('filtros', () => {
    it('[RF28] desde y hasta filtran por la fecha de inicio del torneo, ambos extremos incluidos', async () => {
      await tournamentOn('2026-03-01');
      const june = await tournamentOn('2026-06-01');
      const july = await tournamentOn('2026-07-01');
      await tournamentOn('2026-09-01');
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const inRange = await global(token, '?desde=2026-06-01&hasta=2026-07-01').expect(200);
      const onlyFrom = await global(token, '?desde=2026-07-02').expect(200);
      const onlyUntil = await global(token, '?hasta=2026-02-28').expect(200);

      expect(previews(inRange.body).map((row) => row.tournament.id)).toEqual([july.tournament.id, june.tournament.id]);
      expect(inRange.body.meta.total).toBe(2);
      expect(previews(onlyFrom.body)).toHaveLength(1);
      expect(previews(onlyUntil.body)).toEqual([]);
    });

    it('acepta fecha y hora ISO con zona y los alias from y to', async () => {
      const june = await tournamentOn('2026-06-01');
      await tournamentOn('2026-09-01');
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await global(token, '?from=2026-05-31T00:00:00Z&to=2026-06-01T23:59:59Z').expect(200);

      expect(previews(res.body).map((row) => row.tournament.id)).toEqual([june.tournament.id]);
    });

    it('[RF28] categoriaId deja solo los torneos con esa categoría y renumera el podio dentro de ella', async () => {
      const withB = await tournamentOn('2026-06-01');
      const other = await seedStandings({
        players: GOLDEN_PLAYERS,
        games: GOLDEN_GAMES,
        categories: { p2: 'B', p3: 'B', p5: 'B' },
        tournament: { startDate: new Date('2026-07-01T00:00:00.000Z'), endDate: new Date('2026-07-01T00:00:00.000Z') },
      });
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await global(token, `?categoriaId=${other.categoryIds.get('B')}`).expect(200);

      expect(previews(res.body).map((row) => row.tournament.id)).toEqual([other.tournament.id]);
      expect(previews(res.body)[0]!.podium.map((row) => [row.player.id, row.position])).toEqual([
        [other.ids.p2, 1],
        [other.ids.p3, 2],
        [other.ids.p5, 3],
      ]);
      expect(previews(res.body).map((row) => row.tournament.id)).not.toContain(withB.tournament.id);
    });

    it('desempates cambia el orden del podio de cada torneo', async () => {
      const { ids } = await tournamentOn('2026-06-01');
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      const res = await global(token, '?desempates=wins').expect(200);

      expect(previews(res.body)[0]!.podium.map((row) => row.player.id)).toEqual([ids.p6, ids.p2, ids.p1, ids.p4]);
    });

    it('422 con un rango invertido, una fecha inválida o una paginación fuera de rango', async () => {
      const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

      await global(token, '?desde=2026-07-01&hasta=2026-06-01').expect(422);
      await global(token, '?desde=ayer').expect(422);
      await global(token, '?limit=101').expect(422);
      await global(token, '?page=0').expect(422);
      await global(token, '?categoriaId=x').expect(422);
    });
  });

  it('[RN-18] un torneo finalizado muestra el podio de su copia final', async () => {
    const { tournament, ids } = await tournamentOn('2026-06-01');
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');
    await request(app).patch(`/api/v1/torneos/${tournament.id}/finalizado`).set(...bearer(token)).send({}).expect(200);
    await prisma.game.updateMany({ where: { tournamentId: tournament.id }, data: { result: 'BLACK_WINS' } });

    const res = await global(token).expect(200);

    expect(previews(res.body)[0]!.tournament.status).toBe('FINISHED');
    expect(previews(res.body)[0]!.podium.map((row) => row.player.id)).toEqual([ids.p6, ids.p1, ids.p4]);
  });

  it('no incluye los torneos dados de baja', async () => {
    await tournamentOn('2026-06-01', { isActive: false });
    const active = await tournamentOn('2026-07-01');
    const { token } = await sessionWithRole(app, 'FEDERATION_ADMIN');

    const res = await global(token).expect(200);

    expect(previews(res.body).map((row) => row.tournament.id)).toEqual([active.tournament.id]);
  });

  describe('ámbito', () => {
    it('[C-10] un organizador solo ve los torneos asignados y los que creó, nunca los ajenos', async () => {
      const assigned = await tournamentOn('2026-06-01');
      const foreign = await tournamentOn('2026-07-01');
      const { token, user } = await sessionWithRole(app);
      const created = await tournamentOn('2026-08-01', { createdById: user.id });
      await grantScopedRole(user.id, 'ORGANIZER', 'TOURNAMENT', assigned.tournament.id);

      const res = await global(token).expect(200);

      const ids = previews(res.body).map((row) => row.tournament.id);
      expect(ids).toEqual([created.tournament.id, assigned.tournament.id]);
      expect(ids).not.toContain(foreign.tournament.id);
      expect(res.body.meta.total).toBe(2);
    });

    it('un rol sin torneos alcanzables recibe data vacía y la paginación correcta, no un error', async () => {
      await tournamentOn('2026-06-01');
      const { token, user } = await sessionWithRole(app);
      await grantScopedRole(user.id, 'STATE_ADMIN', 'STATE', '0192b3c4-5d6e-7f80-8192-a3b4c5d6e7f8');

      const res = await global(token).expect(200);

      expect(res.body).toEqual({ data: [], meta: { page: 1, limit: 20, total: 0, totalPages: 1 } });
    });

    it('401 sin token y 403 sin un rol con el permiso', async () => {
      const { token } = await sessionWithRole(app);

      await request(app).get('/api/v1/reportes/clasificacion').expect(401);
      const res = await global(token).expect(403);

      expect(res.body).toMatchObject({ code: 'FORBIDDEN' });
    });
  });
});
