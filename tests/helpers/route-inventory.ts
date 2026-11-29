import type { Express } from 'express';
import { auditRouter } from '../../src/modules/audit/audit.routes.js';
import { authRouter } from '../../src/modules/auth/auth.routes.js';
import { categoryRouter } from '../../src/modules/categories/category.routes.js';
import { docsRouter } from '../../src/modules/docs/docs.routes.js';
import { eventRouter } from '../../src/modules/events/event.routes.js';
import { gameRouter } from '../../src/modules/games/game.routes.js';
import { healthRouter } from '../../src/modules/health/health.routes.js';
import { notificationRouter } from '../../src/modules/notifications/notification.routes.js';
import { pairingRouter } from '../../src/modules/pairings/pairing.routes.js';
import { playerRouter } from '../../src/modules/players/player.routes.js';
import { ratingRouter } from '../../src/modules/ratings/rating.routes.js';
import { registrationRouter } from '../../src/modules/registrations/registration.routes.js';
import { reportRouter } from '../../src/modules/reporting/report.routes.js';
import { roundRouter } from '../../src/modules/rounds/round.routes.js';
import { tournamentRouter } from '../../src/modules/tournaments/tournament.routes.js';

// Enumera las rutas realmente registradas 
const V1 = '/api/v1';
const bilingual = (es: string, en: string): string[] => [`${V1}/${es}`, `${V1}/${en}`];

// Prefijos de los routers montados en app.ts (absolutos) y de los anidados (relativos al router padre)
const ROUTER_MOUNTS = new Map<unknown, readonly string[]>([
  [healthRouter, ['', V1]],
  [authRouter, [`${V1}/auth`]],
  [playerRouter, bilingual('jugadores', 'players')],
  [categoryRouter, bilingual('categorias', 'categories')],
  [tournamentRouter, bilingual('torneos', 'tournaments')],
  [roundRouter, bilingual('rondas', 'rounds')],
  [pairingRouter, bilingual('emparejamientos', 'pairings')],
  [gameRouter, bilingual('partidas', 'games')],
  [auditRouter, [`${V1}/audit-logs`]],
  [eventRouter, bilingual('eventos', 'events')],
  [reportRouter, bilingual('reportes', 'reports')],
  [notificationRouter, bilingual('notificaciones', 'notifications')],
  [docsRouter, ['/api/docs']],
  // Anidados
  [ratingRouter, ['/:id/ratings']],
  [registrationRouter, ['/:id/inscripciones', '/:id/registrations']],
]);

const SEGMENTS: Readonly<Record<string, string>> = {
  api: 'api',
  v1: 'v1',
  docs: 'docs',
  'docs-json': 'docs-json',
  'docs.json': 'docs.json',
  health: 'health',
  auth: 'auth',
  register: 'register',
  login: 'login',
  'refresh-token': 'refresh-token',
  refresh: 'refresh-token',
  me: 'me',
  logout: 'logout',
  'audit-logs': 'audit-logs',
  ratings: 'ratings',
  excel: 'excel',
  pdf: 'pdf',
  balance: 'balance',
  'unread-count': 'unread-count',
  jugadores: 'jugadores',
  players: 'jugadores',
  categorias: 'categorias',
  categories: 'categorias',
  torneos: 'torneos',
  tournaments: 'torneos',
  rondas: 'rondas',
  rounds: 'rondas',
  emparejamientos: 'emparejamientos',
  pairings: 'emparejamientos',
  partidas: 'partidas',
  games: 'partidas',
  eventos: 'eventos',
  events: 'eventos',
  reportes: 'reportes',
  reports: 'reportes',
  notificaciones: 'notificaciones',
  notifications: 'notificaciones',
  inscripciones: 'inscripciones',
  registrations: 'inscripciones',
  pago: 'pago',
  payment: 'pago',
  generar: 'generar',
  generate: 'generar',
  estado: 'estado',
  status: 'estado',
  convocatoria: 'convocatoria',
  inscripciones_cerradas: 'inscripciones_cerradas',
  en_juego: 'en_juego',
  ronda_en_curso: 'ronda_en_curso',
  finalizado: 'finalizado',
  cancelado: 'cancelado',
  'historial-estados': 'historial-estados',
  'status-history': 'historial-estados',
  resumen: 'resumen',
  summary: 'resumen',
  clasificacion: 'clasificacion',
  standings: 'clasificacion',
  desempates: 'desempates',
  tiebreaks: 'desempates',
  pendientes: 'pendientes',
  pending: 'pendientes',
  resultado: 'resultado',
  result: 'resultado',
  'historial-resultados': 'historial-resultados',
  'result-history': 'historial-resultados',
  'leer-todas': 'leer-todas',
  'read-all': 'leer-todas',
  leida: 'leida',
  read: 'leida',
  analitica: 'analitica',
  analytics: 'analitica',
  exportar: 'exportar',
  export: 'exportar',
};

export interface InventoryRoute {
  method: string;
  path: string;
  // Todas las formas registradas de la misma ruta, también con {param}
  variants: string[];
}

interface StackLayer {
  route?: { path: string | string[]; methods: Record<string, boolean> };
  handle: unknown;
}

function stackOf(router: unknown): StackLayer[] {
  const stack = (router as { stack?: unknown }).stack;
  if (!Array.isArray(stack)) {
    throw new Error(
      'No se pudo leer la pila de rutas (¿cambió la estructura interna de router?). Revisa tests/helpers/route-inventory.ts.',
    );
  }
  return stack as StackLayer[];
}

function isRouter(handle: unknown): boolean {
  return typeof handle === 'function' && Array.isArray((handle as { stack?: unknown }).stack);
}

function joinPaths(base: string, path: string): string {
  const joined = `${base}${path}`.replace(/\/{2,}/g, '/');
  const braces = joined.replace(/:([A-Za-z_][A-Za-z0-9_]*)/g, '{$1}');
  return braces.length > 1 && braces.endsWith('/') ? braces.slice(0, -1) : braces || '/';
}

function toCanonical(path: string): string {
  const segments = path
    .split('/')
    .filter((segment) => segment !== '')
    .map((segment) => {
      if (segment.startsWith('{') && segment.endsWith('}')) return segment;
      const canonical = SEGMENTS[segment];
      if (canonical === undefined) {
        throw new Error(
          `El segmento «${segment}» de la ruta «${path}» no está en el diccionario de tests/helpers/route-inventory.ts. ` +
            'Agrégalo con su forma en español (o a sí mismo si es neutro).',
        );
      }
      return canonical;
    });
  return `/${segments.join('/')}`;
}

function collect(router: unknown, bases: readonly string[], found: Map<string, InventoryRoute>): void {
  const visited = new Set<unknown>();

  for (const layer of stackOf(router)) {
    if (layer.route) {
      const paths = Array.isArray(layer.route.path) ? layer.route.path : [layer.route.path];
      const methods = Object.keys(layer.route.methods).filter((method) => layer.route?.methods[method] === true);
      if (methods.includes('_all')) {
        throw new Error('Hay una ruta registrada con `all`: el inventario solo admite métodos concretos.');
      }
      for (const base of bases) {
        for (const routePath of paths) {
          const variant = joinPaths(base, routePath);
          const canonical = toCanonical(variant);
          for (const method of methods) {
            const verb = method.toUpperCase();
            const key = `${verb} ${canonical}`;
            const entry = found.get(key) ?? { method: verb, path: canonical, variants: [] };
            if (!entry.variants.includes(variant)) entry.variants.push(variant);
            found.set(key, entry);
          }
        }
      }
    } else if (isRouter(layer.handle)) {
      if (visited.has(layer.handle)) continue;
      visited.add(layer.handle);
      const prefixes = ROUTER_MOUNTS.get(layer.handle);
      if (!prefixes) {
        throw new Error(
          'Hay un router montado que no está en ROUTER_MOUNTS de tests/helpers/route-inventory.ts: ' +
            'agrégalo con su prefijo y documenta sus operaciones en el registro de OpenAPI.',
        );
      }
      collect(
        layer.handle,
        bases.flatMap((base) => prefixes.map((prefix) => `${base}${prefix}`)),
        found,
      );
    }
  }
}

export function buildRouteInventory(app: Express): InventoryRoute[] {
  const appRouter = (app as unknown as { router: unknown }).router;
  const found = new Map<string, InventoryRoute>();
  collect(appRouter, [''], found);
  return [...found.values()].sort((a, b) =>
    a.path === b.path ? a.method.localeCompare(b.method) : a.path.localeCompare(b.path),
  );
}
