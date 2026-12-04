import 'dotenv/config';
import { PrismaPg } from '@prisma/adapter-pg';
import bcrypt from 'bcrypt';
import { PrismaClient } from '../src/generated/prisma/client.js';
import { assertLoadAllowed, buildLoadPlayers, buildLoadTournaments, LOAD_READER_EMAIL } from './load-data.js';

// Datos para las pruebas de carga. Se puede ejecutar varias veces: las filas tienen
// identificadores fijos y las que ya existen se omiten.

const BATCH = 1_000;

function chunks<T>(items: T[], size: number): T[][] {
  const result: T[][] = [];
  for (let start = 0; start < items.length; start += size) result.push(items.slice(start, start + size));
  return result;
}

async function insertInBatches<T>(rows: T[], insert: (batch: T[]) => Promise<{ count: number }>): Promise<number> {
  let created = 0;
  for (const batch of chunks(rows, BATCH)) created += (await insert(batch)).count;
  return created;
}

async function load(prisma: PrismaClient): Promise<void> {
  const players = buildLoadPlayers();
  const newPlayers = await insertInBatches(players, (data) => prisma.player.createMany({ data, skipDuplicates: true }));

  const tournaments = buildLoadTournaments();
  const newTournaments = await insertInBatches(tournaments, (data) =>
    prisma.tournament.createMany({ data, skipDuplicates: true }),
  );

  // Cuenta sin roles: la carga mide las lecturas de un usuario común, que sí se guardan en caché
  const passwordHash = await bcrypt.hash(process.env['SEED_LOAD_PASSWORD'] ?? 'Carga12345', 12);
  await prisma.user.upsert({
    where: { email: LOAD_READER_EMAIL },
    update: { passwordHash, isActive: true, failedLoginAttempts: 0, lockedUntil: null },
    create: { email: LOAD_READER_EMAIL, passwordHash, fullName: 'Cuenta de pruebas de carga' },
  });

  process.stdout.write(
    `Jugadores de carga: ${newPlayers} creados de ${players.length}\n` +
      `Torneos de carga: ${newTournaments} creados de ${tournaments.length}\n` +
      `Cuenta lectora lista: ${LOAD_READER_EMAIL}\n`,
  );
}

async function main(): Promise<void> {
  assertLoadAllowed(process.env['NODE_ENV']);
  const prisma = new PrismaClient({
    adapter: new PrismaPg({ connectionString: process.env['DATABASE_URL'] }),
  });
  try {
    await load(prisma);
  } finally {
    await prisma.$disconnect();
  }
}

main().catch((error: unknown) => {
  process.stderr.write(`${String(error)}\n`);
  process.exitCode = 1;
});
