import { generateKeyPairSync, randomUUID } from 'node:crypto';
import type { Express } from 'express';
import jwt from 'jsonwebtoken';
import type supertest from 'supertest';
import { env } from '../../src/config/env.js';
import { ROLE_PERMISSIONS, type Permission } from '../../src/domain/permissions/catalog.js';
import { createSession, grantRole, grantScopedRole } from './auth.js';
import { prisma } from './db.js';
import { enrollPlayers } from './registrations.js';
import { makeRound, makeTournament } from './factories.js';

// Ayudantes de la auditoría de seguridad: actores por rol, dos torneos aislados y tokens falsificados.

// Roles del catálogo. Se enumeran a mano para que el tipo sea literal; la prueba de humo comprueba que
// coinciden con ROLE_PERMISSIONS, de modo que un rol nuevo no quede sin actor.
export const ROLE_CODES = [
  'SUPER_ADMIN',
  'FEDERATION_ADMIN',
  'STATE_ADMIN',
  'MUNICIPAL_ADMIN',
  'ORGANIZER',
  'CHIEF_ARBITER',
  'ARBITER',
  'RATING_OFFICER',
  'TREASURER',
  'PLAYER',
] as const;

export type RoleCode = (typeof ROLE_CODES)[number];

// Un actor por rol del catálogo (con ámbito de federación) más los casos de aislamiento
export type ActorKey = RoleCode | 'ownOrganizer' | 'foreignOrganizer' | 'noRole' | 'anonymous';

export interface Actor {
  key: ActorKey;
  userId: string | null;
  sessionId: string | null;
  token: string | null;
  refreshToken: string | null;
  /** Permisos que el actor tiene y en qué ámbito (para decidir el resultado esperado) */
  permissions: readonly Permission[];
  scope: 'FEDERATION' | 'TOURNAMENT_A' | 'TOURNAMENT_B' | 'NONE';
}

export function actorHas(actor: Actor, permission: Permission): boolean {
  return actor.permissions.includes(permission);
}

async function sessionIdOf(userId: string): Promise<string> {
  const session = await prisma.session.findFirstOrThrow({ where: { userId }, orderBy: { createdAt: 'desc' } });
  return session.id;
}

async function makeActor(
  app: Express,
  key: ActorKey,
  permissions: readonly Permission[],
  scope: Actor['scope'],
  grant?: (userId: string) => Promise<void>,
): Promise<Actor> {
  const session = await createSession(app);
  if (grant) await grant(session.user.id);
  return {
    key,
    userId: session.user.id,
    sessionId: await sessionIdOf(session.user.id),
    token: session.token,
    refreshToken: session.refreshToken,
    permissions,
    scope,
  };
}

// Crea todos los actores. Los dos organizadores con ámbito de torneo reciben el rol solo en A o solo en B
export async function createActors(app: Express, tournaments: { a: string; b: string }): Promise<Record<ActorKey, Actor>> {
  const actors: Partial<Record<ActorKey, Actor>> = {};

  for (const role of ROLE_CODES) {
    actors[role] = await makeActor(app, role, ROLE_PERMISSIONS[role] ?? [], 'FEDERATION', (id) => grantRole(id, role));
  }
  const organizer = ROLE_PERMISSIONS['ORGANIZER'] ?? [];
  actors.ownOrganizer = await makeActor(app, 'ownOrganizer', organizer, 'TOURNAMENT_A', (id) =>
    grantScopedRole(id, 'ORGANIZER', 'TOURNAMENT', tournaments.a),
  );
  actors.foreignOrganizer = await makeActor(app, 'foreignOrganizer', organizer, 'TOURNAMENT_B', (id) =>
    grantScopedRole(id, 'ORGANIZER', 'TOURNAMENT', tournaments.b),
  );
  actors.noRole = await makeActor(app, 'noRole', [], 'NONE');
  actors.anonymous = {
    key: 'anonymous',
    userId: null,
    sessionId: null,
    token: null,
    refreshToken: null,
    permissions: [],
    scope: 'NONE',
  };
  return actors as Record<ActorKey, Actor>;
}

// Envía la petición como el actor; el anónimo no manda Authorization
export function as(actor: Actor, req: supertest.Test): supertest.Test {
  return actor.token ? req.set('Authorization', `Bearer ${actor.token}`) : req;
}

// ---------------------------------------------------------------------------------------------
// Tokens falsificados
// ---------------------------------------------------------------------------------------------

export interface ForgeInput {
  userId: string;
  sessionId: string;
  /** Sesión de otro usuario, para el caso de un `sid` ajeno */
  foreignSessionId: string;
  validToken: string;
}

function base64url(value: object): string {
  return Buffer.from(JSON.stringify(value)).toString('base64url');
}

let rsaKey: string | undefined;
function rsaPrivateKey(): string {
  if (!rsaKey) {
    rsaKey = generateKeyPairSync('rsa', { modulusLength: 2048 }).privateKey.export({ type: 'pkcs8', format: 'pem' }).toString();
  }
  return rsaKey;
}

// Cada entrada es un token que el servidor debe rechazar con 401 (nombre → token)
export function forgeTokens(input: ForgeInput): Record<string, string> {
  const secret = env.JWT_SECRET;
  const payload = { sid: input.sessionId };
  const [header = '', body = '', signature = ''] = input.validToken.split('.');
  const flipped = (signature[0] === 'A' ? 'B' : 'A') + signature.slice(1);

  return {
    firmaAlterada: `${header}.${body}.${flipped}`,
    firmaCorrupta: `${header}.${body}.FIRMA_CORRUPTA_MALICIOSA`,
    sinFirma: `${header}.${body}.`,
    algNone: `${base64url({ alg: 'none', typ: 'JWT' })}.${base64url({ sub: input.userId, sid: input.sessionId })}.`,
    hs512: jwt.sign(payload, secret, { algorithm: 'HS512', subject: input.userId, expiresIn: 900 }),
    rs256: jwt.sign(payload, rsaPrivateKey(), { algorithm: 'RS256', subject: input.userId, expiresIn: 900 }),
    otroSecreto: jwt.sign(payload, `${secret}-distinto`, { algorithm: 'HS256', subject: input.userId, expiresIn: 900 }),
    expirado: jwt.sign({ ...payload, exp: Math.floor(Date.now() / 1000) - 60 }, secret, {
      algorithm: 'HS256',
      subject: input.userId,
    }),
    sinSid: jwt.sign({}, secret, { algorithm: 'HS256', subject: input.userId, expiresIn: 900 }),
    sinSub: jwt.sign(payload, secret, { algorithm: 'HS256', expiresIn: 900 }),
    sidInexistente: jwt.sign({ sid: randomUUID() }, secret, { algorithm: 'HS256', subject: input.userId, expiresIn: 900 }),
    sidAjeno: jwt.sign({ sid: input.foreignSessionId }, secret, { algorithm: 'HS256', subject: input.userId, expiresIn: 900 }),
    sidNoUuid: jwt.sign({ sid: "' OR 1=1 --" }, secret, { algorithm: 'HS256', subject: input.userId, expiresIn: 900 }),
  };
}

// ---------------------------------------------------------------------------------------------
// Torneos A y B
// ---------------------------------------------------------------------------------------------

export interface Scenario {
  tournamentId: string;
  categoryId: string;
  playerIds: string[];
  registrationIds: string[];
  roundId: string;
  roundNumber: number;
  pairingIds: string[];
  gameIds: string[];
}

// Torneo en juego con una categoría, cuatro jugadores inscritos y una ronda activa con dos mesas
export async function createScenario(createdById?: string): Promise<Scenario> {
  const tournament = await makeTournament({
    status: 'ROUND_IN_PROGRESS',
    ...(createdById ? { createdById } : {}),
  });
  const category = await prisma.category.create({ data: { name: `Categoría ${tournament.id}` } });
  await prisma.tournamentCategory.create({ data: { tournamentId: tournament.id, categoryId: category.id } });
  const players = await enrollPlayers(tournament.id, category.id, 4);
  const round = await makeRound(tournament.id, 1, { status: 'IN_PROGRESS', startedAt: new Date() });

  const pairingIds: string[] = [];
  const gameIds: string[] = [];
  const mesas = [
    [players[0]!, players[1]!],
    [players[2]!, players[3]!],
  ] as const;
  for (const [index, [white, black]] of mesas.entries()) {
    const pairing = await prisma.pairing.create({
      data: {
        tournamentId: tournament.id,
        roundNumber: 1,
        board: index + 1,
        whitePlayerId: white.id,
        blackPlayerId: black.id,
        game: {
          create: { tournamentId: tournament.id, roundNumber: 1, whitePlayerId: white.id, blackPlayerId: black.id },
        },
      },
      include: { game: true },
    });
    pairingIds.push(pairing.id);
    gameIds.push(pairing.game!.id);
  }

  const registrations = await prisma.registration.findMany({
    where: { tournamentId: tournament.id },
    orderBy: { folio: 'asc' },
  });
  return {
    tournamentId: tournament.id,
    categoryId: category.id,
    playerIds: players.map((p) => p.id),
    registrationIds: registrations.map((r) => r.id),
    roundId: round.id,
    roundNumber: round.number,
    pairingIds,
    gameIds,
  };
}

// Estado completo de las filas ligadas a un torneo, para comprobar que una petición denegada no cambió nada
export async function snapshot(tournamentId: string) {
  const games = await prisma.game.findMany({ where: { tournamentId }, orderBy: { id: 'asc' } });
  return {
    tournament: await prisma.tournament.findUnique({ where: { id: tournamentId } }),
    categories: await prisma.tournamentCategory.findMany({ where: { tournamentId }, orderBy: { categoryId: 'asc' } }),
    registrations: await prisma.registration.findMany({ where: { tournamentId }, orderBy: { id: 'asc' } }),
    rounds: await prisma.round.findMany({ where: { tournamentId }, orderBy: { number: 'asc' } }),
    pairings: await prisma.pairing.findMany({ where: { tournamentId }, orderBy: { id: 'asc' } }),
    games,
    resultHistory: await prisma.gameResultHistory.findMany({
      where: { gameId: { in: games.map((g) => g.id) } },
      orderBy: { id: 'asc' },
    }),
    stateChanges: await prisma.stateChange.findMany({
      where: { entityId: tournamentId },
      orderBy: { id: 'asc' },
    }),
  };
}
