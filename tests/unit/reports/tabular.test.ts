import { describe, expect, it } from 'vitest';
import {
  analyticsToReport,
  balanceToReport,
  leadersToReport,
  pdfLines,
  standingsToReport,
  type AnalyticsExport,
  type BalanceExport,
  type LeadersExport,
  type StandingsExport,
  type TabularReport,
} from '../../../src/domain/reports/tabular.js';

const standings: StandingsExport = {
  title: 'Clasificación · Abierto de Los Mochis',
  criteria: ['BUCHHOLZ', 'SONNEBORN_BERGER', 'DIRECT_ENCOUNTER'],
  rows: [
    { position: 1, playerName: 'Ana Pérez', clubCode: 'AJE', federation: 'MEX', rating: 1850.5, points: 3, tiebreaks: { BUCHHOLZ: 6.5, SONNEBORN_BERGER: 7.25 } },
    { position: 2, playerName: 'Luis Soto', clubCode: null, federation: 'MEX', rating: null, points: 2, tiebreaks: {} },
  ],
};

const leaders: LeadersExport = {
  title: 'Clasificación global',
  tournaments: [
    {
      tournamentName: 'Abierto',
      status: 'FINISHED',
      players: 12,
      leaders: [
        { position: 1, playerName: 'Ana Pérez', points: 4 },
        { position: 2, playerName: 'Luis Soto', points: 3.5 },
      ],
    },
    { tournamentName: 'Interno', status: 'REGISTRATION_OPEN', players: 0, leaders: [] },
  ],
};

const analytics: AnalyticsExport = {
  title: 'Analítica',
  clubs: [{ club: 'AJE', count: 3 }, { club: null, count: 1 }],
  federations: [{ federation: 'MEX', count: 4 }],
  ratings: { buckets: [{ from: 1400, to: 1599, count: 2 }], unrated: 1 },
  results: { whiteWins: 3, blackWins: 2, draws: 1, pending: 4, played: 6 },
  rounds: [{ roundNumber: 1, games: 5, played: 5 }],
  duration: { averageMinutes: 37.5, games: 2 },
  registrations: [{ tournamentName: 'Abierto', categoryName: 'Libre', active: 10, cancelled: 2 }],
  performance: [{ playerName: 'Ana Pérez', games: 3, points: 3, percentage: 100 }],
  honor: [{ tournamentName: 'Abierto', categoryName: 'Libre', position: 1, playerName: 'Ana Pérez', points: 3 }],
  eloChanges: [{ tournamentName: 'Abierto', playerName: 'Ana Pérez', change: 12.4, ratedGames: 3, unratedGames: 0 }],
};

const balance: BalanceExport = {
  title: 'Balance',
  tournaments: [
    { tournamentName: 'Abierto', capacity: 8, active: 5, cancelled: 1, confirmedAmount: 99.99, pendingAmount: 33.33, totalAmount: 133.32, occupancy: 62.5 },
    { tournamentName: 'Interno', capacity: null, active: 0, cancelled: 0, confirmedAmount: 0, pendingAmount: 0, totalAmount: 0, occupancy: null },
  ],
  categories: [{ tournamentName: 'Abierto', categoryName: 'Libre', active: 4, cancelled: 1, confirmedAmount: 99.99, pendingAmount: 33.33, totalAmount: 133.32 }],
  totals: { active: 5, cancelled: 1, confirmedCount: 3, pendingCount: 2, confirmedAmount: 99.99, pendingAmount: 33.33, totalAmount: 133.32 },
};

// Palabras que no pueden aparecer en ningún encabezado de un reporte (RN-07, C-15)
const FORBIDDEN_HEADERS = /tel[eé]fono|phone|correo|e-?mail|nacimiento|birth|identificaci[oó]n|national|curp|contacto|contrase[nñ]a|password/i;

const allReports = (): TabularReport[] => [
  standingsToReport(standings),
  leadersToReport(leaders),
  analyticsToReport(analytics),
  balanceToReport(balance),
];

describe('[RF30] clasificación a tabla', () => {
  const report = standingsToReport(standings);

  it('una hoja con el jugador, sus datos públicos y una columna por desempate', () => {
    expect(report.title).toBe('Clasificación · Abierto de Los Mochis');
    expect(report.sheets).toHaveLength(1);
    expect(report.sheets[0]?.name).toBe('Clasificación');
    expect(report.sheets[0]?.headers).toEqual([
      'Pos.',
      'Jugador',
      'Club',
      'Federación',
      'Rating',
      'Puntos',
      'Buchholz',
      'Sonneborn-Berger',
      'Enfrentamiento directo',
    ]);
  });

  it('los valores faltantes salen como celda vacía (null), no como 0', () => {
    expect(report.sheets[0]?.rows).toEqual([
      [1, 'Ana Pérez', 'AJE', 'MEX', 1850.5, 3, 6.5, 7.25, null],
      [2, 'Luis Soto', null, 'MEX', null, 2, null, null, null],
    ]);
  });

  it('sin criterios solo hay columnas de datos', () => {
    const plain = standingsToReport({ ...standings, criteria: [], rows: [] });

    expect(plain.sheets[0]?.headers).toHaveLength(6);
    expect(plain.sheets[0]?.rows).toEqual([]);
  });

  it('cada criterio conocido tiene su etiqueta en español', () => {
    const all = standingsToReport({
      ...standings,
      criteria: ['BUCHHOLZ', 'BUCHHOLZ_CUT1', 'BUCHHOLZ_MEDIAN1', 'SONNEBORN_BERGER', 'WINS', 'BLACK_WINS', 'DIRECT_ENCOUNTER', 'PROGRESSIVE'],
      rows: [],
    });

    expect(all.sheets[0]?.headers.slice(6)).toEqual([
      'Buchholz',
      'Buchholz corte 1',
      'Buchholz mediano 1',
      'Sonneborn-Berger',
      'Victorias',
      'Victorias con negras',
      'Enfrentamiento directo',
      'Progresivo',
    ]);
  });
});

describe('[RF27] clasificación global a tabla', () => {
  it('una fila por líder y una fila vacía para el torneo sin jugadores', () => {
    const report = leadersToReport(leaders);

    expect(report.sheets[0]?.headers).toEqual(['Torneo', 'Estado', 'Jugadores', 'Pos.', 'Jugador', 'Puntos']);
    expect(report.sheets[0]?.rows).toEqual([
      ['Abierto', 'FINISHED', 12, 1, 'Ana Pérez', 4],
      ['Abierto', 'FINISHED', 12, 2, 'Luis Soto', 3.5],
      ['Interno', 'REGISTRATION_OPEN', 0, null, null, null],
    ]);
  });
});

describe('[RF28][RF30] analítica a tablas', () => {
  const report = analyticsToReport(analytics);
  const sheet = (name: string) => report.sheets.find((candidate) => candidate.name === name);

  it('una hoja por agregación, con nombres legibles', () => {
    expect(report.sheets.map((candidate) => candidate.name)).toEqual([
      'Resumen',
      'Clubes',
      'Federaciones',
      'Rating',
      'Partidas por ronda',
      'Inscripciones',
      'Rendimiento',
      'Cuadro de honor',
      'Variación de Elo (estimada)',
    ]);
  });

  it('el resumen reúne los resultados y la duración media', () => {
    expect(sheet('Resumen')?.rows).toEqual([
      ['Victorias de blancas', 3],
      ['Victorias de negras', 2],
      ['Tablas', 1],
      ['Partidas pendientes', 4],
      ['Partidas con resultado', 6],
      ['Duración media (minutos)', 37.5],
      ['Partidas con duración conocida', 2],
    ]);
  });

  it('sin duración conocida el promedio queda vacío', () => {
    const empty = analyticsToReport({ ...analytics, duration: { averageMinutes: null, games: 0 } });

    expect(empty.sheets[0]?.rows).toContainEqual(['Duración media (minutos)', null]);
  });

  it('clubes sin valor salen como «Sin club» y el rating incluye a los sin valorar', () => {
    expect(sheet('Clubes')?.rows).toEqual([['AJE', 3], ['Sin club', 1]]);
    expect(sheet('Rating')?.rows).toEqual([['1400-1599', 2], ['Sin rating', 1]]);
  });

  it('rendimiento, cuadro de honor y variación de Elo con sus encabezados', () => {
    expect(sheet('Rendimiento')?.headers).toEqual(['Jugador', 'Partidas', 'Puntos', 'Porcentaje']);
    expect(sheet('Cuadro de honor')?.rows).toEqual([['Abierto', 'Libre', 1, 'Ana Pérez', 3]]);
    expect(sheet('Variación de Elo (estimada)')?.headers).toEqual([
      'Torneo',
      'Jugador',
      'Variación estimada',
      'Partidas valoradas',
      'Partidas sin valorar',
    ]);
  });

  it('una analítica vacía conserva todas las hojas, sin filas de datos', () => {
    const empty = analyticsToReport({
      title: 'Analítica',
      clubs: [],
      federations: [],
      ratings: { buckets: [], unrated: 0 },
      results: { whiteWins: 0, blackWins: 0, draws: 0, pending: 0, played: 0 },
      rounds: [],
      duration: { averageMinutes: null, games: 0 },
      registrations: [],
      performance: [],
      honor: [],
      eloChanges: [],
    });

    expect(empty.sheets).toHaveLength(9);
    expect(empty.sheets.find((candidate) => candidate.name === 'Clubes')?.rows).toEqual([]);
    expect(empty.sheets.find((candidate) => candidate.name === 'Rating')?.rows).toEqual([]);
  });
});

describe('[RF29][RF30] balance a tablas', () => {
  const report = balanceToReport(balance);

  it('hojas de torneos, categorías y totales', () => {
    expect(report.sheets.map((candidate) => candidate.name)).toEqual(['Torneos', 'Categorías', 'Totales']);
    expect(report.sheets[0]?.headers).toEqual([
      'Torneo',
      'Cupo',
      'Activas',
      'Canceladas',
      'Ingresos confirmados',
      'Ingresos pendientes',
      'Total',
      'Ocupación (%)',
    ]);
  });

  it('un cupo no definido deja vacías las celdas de cupo y ocupación', () => {
    expect(report.sheets[0]?.rows).toEqual([
      ['Abierto', 8, 5, 1, 99.99, 33.33, 133.32, 62.5],
      ['Interno', null, 0, 0, 0, 0, 0, null],
    ]);
  });

  it('los totales salen en una sola fila', () => {
    expect(report.sheets[2]?.rows).toEqual([[5, 1, 3, 2, 99.99, 33.33, 133.32]]);
  });
});

describe('[RN-07][C-15] ningún encabezado es de contacto', () => {
  it('ninguna hoja de ningún reporte nombra teléfono, correo, nacimiento ni identificación', () => {
    for (const report of allReports()) {
      for (const sheet of report.sheets) {
        for (const header of [sheet.name, ...sheet.headers]) expect(header).not.toMatch(FORBIDDEN_HEADERS);
      }
    }
  });

  it('cada fila tiene tantas celdas como encabezados', () => {
    for (const report of allReports()) {
      for (const sheet of report.sheets) {
        for (const row of sheet.rows) expect(row).toHaveLength(sheet.headers.length);
      }
    }
  });
});

describe('[RF30] filas de texto para el PDF', () => {
  it('título, hoja, encabezados y filas separados por barras; null como vacío', () => {
    const lines = pdfLines(standingsToReport(standings));

    expect(lines[0]).toBe('Clasificación · Abierto de Los Mochis');
    expect(lines).toContain('Pos. | Jugador | Club | Federación | Rating | Puntos | Buchholz | Sonneborn-Berger | Enfrentamiento directo');
    expect(lines).toContain('1 | Ana Pérez | AJE | MEX | 1850.5 | 3 | 6.5 | 7.25 | ');
    expect(lines).toContain('2 | Luis Soto |  | MEX |  | 2 |  |  | ');
  });

  it('cada hoja se anuncia con su nombre y se separa de la siguiente con una línea en blanco', () => {
    const lines = pdfLines(balanceToReport(balance));

    expect(lines).toContain('Torneos');
    expect(lines).toContain('Categorías');
    expect(lines).toContain('Totales');
    expect(lines.filter((line) => line === '')).toHaveLength(3);
  });

  it('es estable: la misma entrada da las mismas filas', () => {
    expect(pdfLines(analyticsToReport(analytics))).toEqual(pdfLines(analyticsToReport(analytics)));
  });

  it('una hoja sin filas muestra solo sus encabezados', () => {
    const lines = pdfLines(standingsToReport({ ...standings, rows: [] }));

    expect(lines.filter((line) => line.startsWith('1 |'))).toEqual([]);
    expect(lines.some((line) => line.startsWith('Pos. |'))).toBe(true);
  });
});

describe('[RF30] los convertidores no modifican su entrada', () => {
  it('aceptan estructuras congeladas', () => {
    const frozen = <T extends object>(value: T): T => Object.freeze(JSON.parse(JSON.stringify(value)) as T);

    expect(() => {
      standingsToReport(frozen(standings));
      leadersToReport(frozen(leaders));
      analyticsToReport(frozen(analytics));
      balanceToReport(frozen(balance));
    }).not.toThrow();
  });
});
