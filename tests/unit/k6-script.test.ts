import { readFileSync } from 'node:fs';
import { describe, expect, it } from 'vitest';
import { LOAD_READER_EMAIL } from '../../prisma/load-data.js';
import { listPlayersQuerySchema } from '../../src/modules/players/player.schemas.js';
import { listTournamentsQuerySchema } from '../../src/modules/tournaments/tournament.schemas.js';

// El guion se evalúa con dobles de las funciones de k6, que no existen en Node
const fuente = readFileSync(new URL('../../scripts/k6_load_test.js', import.meta.url), 'utf8');

interface Respuesta {
  status: number;
  json: (campo: string) => unknown;
}

interface Peticion {
  metodo: 'GET' | 'POST';
  url: URL;
  cabeceras: Record<string, string>;
  cuerpo?: string;
}

interface Guion {
  options: { stages: { duration: string; target: number }[]; thresholds: Record<string, string[]> };
  setup: () => { token: unknown };
  iteracion: (datos: { token: unknown }) => void;
}

const respuesta = (status: number, cuerpo: Record<string, unknown>): Respuesta => ({
  status,
  json: (campo) => cuerpo[campo],
});

const CORRECTA = respuesta(200, { token: 'token-de-prueba', data: [], meta: { page: 1 } });

function cargar(contestar: () => Respuesta = () => CORRECTA, entorno: Record<string, string> = {}) {
  const peticiones: Peticion[] = [];
  const comprobaciones: boolean[] = [];
  const http = {
    get(url: string, parametros?: { headers?: Record<string, string> }) {
      peticiones.push({ metodo: 'GET', url: new URL(url), cabeceras: parametros?.headers ?? {} });
      return contestar();
    },
    post(url: string, cuerpo: string, parametros?: { headers?: Record<string, string> }) {
      peticiones.push({ metodo: 'POST', url: new URL(url), cabeceras: parametros?.headers ?? {}, cuerpo });
      return contestar();
    },
  };
  const check = (res: Respuesta, reglas: Record<string, (r: Respuesta) => boolean>) => {
    const resultados = Object.values(reglas).map((regla) => regla(res));
    comprobaciones.push(...resultados);
    return resultados.every(Boolean);
  };

  const cuerpo = fuente
    .replace(/^import .*$/gm, '')
    .replace(/^export default function /m, 'function iteracion')
    .replace(/^export /gm, '');
  const fabrica = new Function('http', 'check', 'sleep', '__ENV', `${cuerpo}\nreturn { options, setup, iteracion };`);
  const guion = fabrica(http, check, () => undefined, entorno) as Guion;

  return { guion, peticiones, comprobaciones };
}

function iterar(contestar?: () => Respuesta) {
  const cargado = cargar(contestar);
  cargado.guion.iteracion({ token: 'token-de-prueba' });
  return cargado;
}

describe('guion de carga (RNF14-plan, RNF15-plan)', () => {
  it('[RNF14-plan] conserva las etapas: calentamiento, carga de 100 y pico de 250', () => {
    expect(cargar().guion.options.stages).toEqual([
      { duration: '15s', target: 20 },
      { duration: '30s', target: 100 },
      { duration: '10s', target: 250 },
      { duration: '15s', target: 0 },
    ]);
  });

  it('[RNF14-plan] exige p(95) menor que 200 ms, menos de 1 % de errores y más de 99 % de comprobaciones', () => {
    expect(cargar().guion.options.thresholds).toEqual({
      http_req_duration: ['p(95)<200'],
      http_req_failed: ['rate<0.01'],
      checks: ['rate>0.99'],
    });
  });

  it('[RNF14-plan] inicia sesión una vez con la cuenta lectora y devuelve el token', () => {
    const { guion, peticiones } = cargar();

    expect(guion.setup()).toEqual({ token: 'token-de-prueba' });
    expect(peticiones).toHaveLength(1);
    expect(peticiones[0]?.url.pathname).toBe('/api/v1/auth/login');
    expect(JSON.parse(peticiones[0]?.cuerpo ?? '{}')).toMatchObject({ email: LOAD_READER_EMAIL });
  });

  it('[RNF14-plan] aborta con un mensaje claro si no puede iniciar sesión', () => {
    const { guion } = cargar(() => respuesta(401, {}));

    expect(() => guion.setup()).toThrow(/No se pudo iniciar sesion.*401/);
  });

  it('[RNF14-plan] recorre las cinco lecturas, con el token en las protegidas', () => {
    const { peticiones } = iterar();

    expect(peticiones.map((p) => `${p.url.pathname}${p.url.search}`)).toEqual([
      '/api/v1/health',
      '/api/v1/torneos?page=1&limit=20',
      '/api/v1/torneos?q=carga&estado=convocatoria&limit=10',
      '/api/v1/jugadores?ratingMin=1000&limit=10',
      '/api/v1/notificaciones/unread-count',
    ]);
    for (const peticion of peticiones.slice(1)) {
      expect(peticion.cabeceras['Authorization']).toBe('Bearer token-de-prueba');
    }
  });

  it('[RNF14-plan] la API acepta todos los parámetros que envía el guion', () => {
    const esquemas = { '/api/v1/torneos': listTournamentsQuerySchema, '/api/v1/jugadores': listPlayersQuerySchema };
    let revisadas = 0;

    for (const peticion of iterar().peticiones) {
      const esquema = esquemas[peticion.url.pathname as keyof typeof esquemas];
      if (!esquema) continue;
      const consulta = Object.fromEntries(peticion.url.searchParams);
      const validada = esquema.parse(consulta);
      // Un parámetro desconocido se descartaría en silencio: todos deben sobrevivir a la validación
      for (const nombre of Object.keys(consulta)) expect(validada).toHaveProperty(nombre);
      revisadas += 1;
    }

    expect(revisadas).toBe(3);
  });

  it('[RNF14-plan] ninguna comprobación admite un 401 como éxito', () => {
    const { comprobaciones } = iterar(() => respuesta(401, { data: [], meta: {} }));

    expect(comprobaciones).toHaveLength(5);
    expect(comprobaciones.every((resultado) => !resultado)).toBe(true);
  });

  it('[RNF14-plan] las respuestas correctas pasan todas las comprobaciones', () => {
    const { comprobaciones } = iterar();

    expect(comprobaciones).toHaveLength(5);
    expect(comprobaciones.every(Boolean)).toBe(true);
  });
});
