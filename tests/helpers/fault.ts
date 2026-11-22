import { prisma } from './db.js';

type Operation = 'INSERT' | 'UPDATE';

// Falla forzada en la base: un disparador temporal que rechaza la escritura. Se instala solo durante `work` y se
// quita siempre, aunque la prueba falle, para no contaminar las demás (las pruebas comparten una sola base)
export async function withDatabaseFault<T>(
  fault: { table: string; operation: Operation; when?: string },
  work: () => Promise<T>,
): Promise<T> {
  const name = `test_forced_failure_${fault.table}`;
  await prisma.$executeRawUnsafe(
    `CREATE OR REPLACE FUNCTION ${name}() RETURNS trigger LANGUAGE plpgsql AS $$ BEGIN RAISE EXCEPTION 'fallo forzado por la prueba'; END $$`,
  );
  await prisma.$executeRawUnsafe(
    `CREATE TRIGGER ${name} BEFORE ${fault.operation} ON ${fault.table} FOR EACH ROW ${
      fault.when ? `WHEN (${fault.when})` : ''
    } EXECUTE FUNCTION ${name}()`,
  );
  try {
    return await work();
  } finally {
    await prisma.$executeRawUnsafe(`DROP TRIGGER IF EXISTS ${name} ON ${fault.table}`);
    await prisma.$executeRawUnsafe(`DROP FUNCTION IF EXISTS ${name}()`);
  }
}
