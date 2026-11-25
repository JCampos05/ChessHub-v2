import type { Prisma } from '../generated/prisma/client.js';
import { aggregateTypeOf, buildPayload, type EventType } from '../domain/events/catalog.js';
import { cache, STANDINGS_CACHE_RESOURCE } from './cache.js';
import { logger } from './logger.js';
import { prisma } from './prisma.js';
import { getDomainEventQueue } from './queue.js';
import { getRequestContext } from './request-context.js';

export type Tx = Prisma.TransactionClient;

export type AuditAction = 'CREATE' | 'UPDATE' | 'DELETE_LOGICAL' | 'STATE_CHANGE' | 'RESULT';

export interface AuditEntry {
  action: AuditAction;
  entityType: string;
  entityId: string;
  before?: Prisma.InputJsonValue | null;
  after?: Prisma.InputJsonValue | null;
  // Por omisión, el actor de la petición; los procesos sin petición pueden indicarlo
  actorId?: string | null;
}

export interface EmitInput {
  type: EventType;
  aggregateId: string;
  // Datos del evento: solo se conservan los campos permitidos para su tipo
  data: Readonly<Record<string, unknown>>;
}

export interface Tracker {
  tx: Tx;
  // Inserta la fila de bitácora en la misma transacción
  audit(entry: AuditEntry): Promise<void>;
  // Inserta el evento de dominio en la misma transacción; se encola al confirmar
  emit(input: EmitInput): Promise<void>;
}

export interface TrackedOptions {
  // Torneo cuya fila se bloquea durante toda la operación
  lockTournamentId?: string;
  actorId?: string | null;
}

const TX_OPTIONS = { maxWait: 15_000, timeout: 30_000 } as const;
const IP_MAX_LENGTH = 45;

// Encola sin esperar: el evento ya está guardado, y si Redis falla lo recupera el barrido 
function enqueueAfterCommit(eventIds: readonly string[]): void {
  for (const eventId of eventIds) {
    void (async () => {
      try {
        await getDomainEventQueue().enqueue({ eventId });
      } catch (error) {
        logger.warn({ err: error, eventId }, 'No se pudo encolar el evento de dominio; lo recuperará el barrido');
      }
    })();
  }
}

// Ejecuta un cambio con su bitácora y sus eventos en una sola transacción: o se confirman los tres o ninguno.
// Tras el commit encola los eventos sin esperar. Sin contexto de petición (scripts, pruebas) guarda IP y petición nulas
export async function runTracked<T>(options: TrackedOptions, work: (tracker: Tracker) => Promise<T>): Promise<T> {
  const eventIds: string[] = [];
  let audited = false;

  const result = await prisma.$transaction(async (tx) => {
    // El candado va primero: la hora de cada evento se toma después y refleja el orden de confirmación
    if (options.lockTournamentId !== undefined) {
      await tx.tournament.updateMany({ where: { id: options.lockTournamentId }, data: { updatedAt: new Date() } });
    }

    const context = getRequestContext();
    const actorOf = (explicit?: string | null) => explicit ?? options.actorId ?? context.actorId ?? null;

    const tracker: Tracker = {
      tx,
      async audit(entry) {
        audited = true;
        await tx.auditLog.create({
          data: {
            actorId: actorOf(entry.actorId),
            action: entry.action,
            entityType: entry.entityType,
            entityId: entry.entityId,
            ...(entry.before == null ? {} : { before: entry.before }),
            ...(entry.after == null ? {} : { after: entry.after }),
            requestId: context.requestId ?? null,
            ipAddress: context.ip === undefined ? null : context.ip.slice(0, IP_MAX_LENGTH),
          },
        });
      },
      async emit(input) {
        const created = await tx.domainEvent.create({
          data: {
            type: input.type,
            aggregateType: aggregateTypeOf(input.type),
            aggregateId: input.aggregateId,
            payload: buildPayload(input.type, input.data) as Prisma.InputJsonObject,
            actorId: actorOf(),
            occurredAt: new Date(),
          },
          select: { id: true },
        });
        eventIds.push(created.id);
      },
    };

    return work(tracker);
  }, TX_OPTIONS);

  // Toda operación que deja bitácora (inscripciones, rondas, mesas, resultados, estado) puede cambiar la clasificación:
  // se invalida la caché ya confirmada la transacción. La caché nunca propaga errores
  if (audited) await cache.bump(STANDINGS_CACHE_RESOURCE);
  enqueueAfterCommit(eventIds);
  return result;
}
