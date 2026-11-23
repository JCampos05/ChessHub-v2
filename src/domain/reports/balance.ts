// Balance de ingresos y ocupación: lógica pura sobre filas ya cargadas
// El dinero se suma en centavos enteros para que 3 × 33.33 sea exactamente 99.99

export interface BalanceTournament {
  tournamentId: string;
  maxPlayers: number | null;
}

export interface BalanceCategory {
  categoryId: string;
  costCents: number;
}

export interface BalanceRegistration {
  tournamentId: string;
  categoryId: string;
  status: 'ACTIVE' | 'CANCELLED';
  paymentStatus: 'PENDING' | 'CONFIRMED';
}

export interface BalanceFigures {
  active: number;
  cancelled: number;
  confirmedCount: number;
  pendingCount: number;
  confirmedAmount: number;
  pendingAmount: number;
  totalAmount: number;
}

export interface CategoryBalance extends BalanceFigures {
  tournamentId: string;
  categoryId: string;
}

export interface TournamentBalance extends BalanceFigures {
  tournamentId: string;
  capacity: number | null;
  // Activas entre cupo, de 0 a 100 con un decimal; null si el torneo no tiene cupo definido
  occupancy: number | null;
}

export interface BalanceReport {
  tournaments: TournamentBalance[];
  categories: CategoryBalance[];
  totals: BalanceFigures;
}

export interface BalanceInput {
  tournaments: readonly BalanceTournament[];
  categories: readonly BalanceCategory[];
  registrations: readonly BalanceRegistration[];
}

export const toCents = (amount: number): number => Math.round(amount * 100);

interface Counters {
  active: number;
  cancelled: number;
  confirmedCount: number;
  pendingCount: number;
  confirmedCents: number;
  pendingCents: number;
}

const emptyCounters = (): Counters => ({
  active: 0,
  cancelled: 0,
  confirmedCount: 0,
  pendingCount: 0,
  confirmedCents: 0,
  pendingCents: 0,
});

function addTo(target: Counters, registration: BalanceRegistration, costCents: number): void {
  // Una inscripción cancelada no genera ingreso, aunque su pago hubiera estado confirmado
  if (registration.status === 'CANCELLED') {
    target.cancelled += 1;
    return;
  }
  target.active += 1;
  if (registration.paymentStatus === 'CONFIRMED') {
    target.confirmedCount += 1;
    target.confirmedCents += costCents;
  } else {
    target.pendingCount += 1;
    target.pendingCents += costCents;
  }
}

const figures = (counters: Counters): BalanceFigures => ({
  active: counters.active,
  cancelled: counters.cancelled,
  confirmedCount: counters.confirmedCount,
  pendingCount: counters.pendingCount,
  confirmedAmount: counters.confirmedCents / 100,
  pendingAmount: counters.pendingCents / 100,
  totalAmount: (counters.confirmedCents + counters.pendingCents) / 100,
});

const roundToOneDecimal = (value: number): number => Math.round(value * 10) / 10;

export function buildBalance({ tournaments, categories, registrations }: BalanceInput): BalanceReport {
  const costOf = new Map(categories.map((category) => [category.categoryId, category.costCents]));
  const byTournament = new Map<string, Counters>(tournaments.map((tournament) => [tournament.tournamentId, emptyCounters()]));
  const byCategory = new Map<string, { tournamentId: string; categoryId: string; counters: Counters }>();
  const totals = emptyCounters();

  for (const registration of registrations) {
    const tournamentCounters = byTournament.get(registration.tournamentId);
    if (!tournamentCounters) continue;

    const costCents = costOf.get(registration.categoryId) ?? 0;
    const key = `${registration.tournamentId}|${registration.categoryId}`;
    const categoryEntry = byCategory.get(key) ?? {
      tournamentId: registration.tournamentId,
      categoryId: registration.categoryId,
      counters: emptyCounters(),
    };
    byCategory.set(key, categoryEntry);

    addTo(categoryEntry.counters, registration, costCents);
    addTo(tournamentCounters, registration, costCents);
    addTo(totals, registration, costCents);
  }

  return {
    tournaments: [...tournaments]
      .sort((a, b) => a.tournamentId.localeCompare(b.tournamentId))
      .map((tournament) => ({
        tournamentId: tournament.tournamentId,
        capacity: tournament.maxPlayers,
        ...figures(byTournament.get(tournament.tournamentId) ?? emptyCounters()),
        occupancy:
          tournament.maxPlayers === null || tournament.maxPlayers === 0
            ? null
            : roundToOneDecimal(((byTournament.get(tournament.tournamentId)?.active ?? 0) / tournament.maxPlayers) * 100),
      })),
    categories: [...byCategory.values()]
      .sort((a, b) => a.tournamentId.localeCompare(b.tournamentId) || a.categoryId.localeCompare(b.categoryId))
      .map(({ tournamentId, categoryId, counters }) => ({ tournamentId, categoryId, ...figures(counters) })),
    totals: figures(totals),
  };
}
