-- Resultados de partidas, eventos de dominio, bitácora de auditoría y resumen por torneo

-- AlterTable: versión optimista de la partida
ALTER TABLE "games" ADD COLUMN "version" INTEGER NOT NULL DEFAULT 1;
ALTER TABLE "games" ADD CONSTRAINT "games_version_chk" CHECK ("version" >= 1);

-- CreateTable
CREATE TABLE "game_result_history" (
    "id" UUID NOT NULL,
    "game_id" UUID NOT NULL,
    "previous_result" "game_result" NOT NULL,
    "new_result" "game_result" NOT NULL,
    "changed_by_id" UUID,
    "reason" TEXT,
    "is_correction" BOOLEAN NOT NULL,
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "game_result_history_pkey" PRIMARY KEY ("id"),
    -- Solo se guardan cambios reales y el motivo está acotado
    CONSTRAINT "game_result_history_change_chk" CHECK ("previous_result" <> "new_result"),
    CONSTRAINT "game_result_history_reason_chk" CHECK ("reason" IS NULL OR char_length("reason") <= 500)
);

-- CreateTable
CREATE TABLE "domain_events" (
    "id" UUID NOT NULL,
    "type" TEXT NOT NULL,
    "aggregate_type" TEXT NOT NULL,
    "aggregate_id" UUID NOT NULL,
    "payload" JSONB NOT NULL DEFAULT '{}',
    "actor_id" UUID,
    "occurred_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "processed_at" TIMESTAMPTZ(3),
    "attempts" INTEGER NOT NULL DEFAULT 0,
    "last_error" TEXT,

    CONSTRAINT "domain_events_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "domain_events_attempts_chk" CHECK ("attempts" >= 0)
);

-- CreateTable
CREATE TABLE "audit_logs" (
    "id" UUID NOT NULL,
    "actor_id" UUID,
    "action" TEXT NOT NULL,
    "entity_type" TEXT NOT NULL,
    "entity_id" UUID NOT NULL,
    "before" JSONB,
    "after" JSONB,
    "request_id" TEXT,
    "ip_address" VARCHAR(45),
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "audit_logs_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "audit_logs_action_chk" CHECK ("action" IN ('CREATE', 'UPDATE', 'DELETE_LOGICAL', 'STATE_CHANGE', 'RESULT'))
);

-- CreateTable
CREATE TABLE "tournament_summaries" (
    "tournament_id" UUID NOT NULL,
    "registrations_active" INTEGER NOT NULL DEFAULT 0,
    "rounds_generated" INTEGER NOT NULL DEFAULT 0,
    "rounds_finished" INTEGER NOT NULL DEFAULT 0,
    "games_played" INTEGER NOT NULL DEFAULT 0,
    "games_pending" INTEGER NOT NULL DEFAULT 0,
    "last_event_id" UUID,
    "last_event_at" TIMESTAMPTZ(3),
    "updated_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "tournament_summaries_pkey" PRIMARY KEY ("tournament_id"),
    CONSTRAINT "tournament_summaries_counts_chk" CHECK (
        "registrations_active" >= 0 AND "rounds_generated" >= 0 AND "rounds_finished" >= 0
        AND "games_played" >= 0 AND "games_pending" >= 0
    )
);

-- CreateIndex
CREATE INDEX "game_result_history_game_id_created_at_idx" ON "game_result_history"("game_id", "created_at" DESC);
CREATE INDEX "domain_events_aggregate_id_occurred_at_idx" ON "domain_events"("aggregate_id", "occurred_at" DESC);
CREATE INDEX "domain_events_type_occurred_at_idx" ON "domain_events"("type", "occurred_at" DESC);
CREATE INDEX "audit_logs_entity_type_entity_id_created_at_idx" ON "audit_logs"("entity_type", "entity_id", "created_at" DESC);
CREATE INDEX "audit_logs_actor_id_created_at_idx" ON "audit_logs"("actor_id", "created_at" DESC);
CREATE INDEX "audit_logs_created_at_idx" ON "audit_logs"("created_at" DESC);

-- El barrido de eventos pendientes solo recorre los que aún no se procesan
CREATE INDEX "domain_events_pending_idx" ON "domain_events"("occurred_at") WHERE "processed_at" IS NULL;

-- AddForeignKey
ALTER TABLE "game_result_history" ADD CONSTRAINT "game_result_history_game_id_fkey" FOREIGN KEY ("game_id") REFERENCES "games"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "game_result_history" ADD CONSTRAINT "game_result_history_changed_by_id_fkey" FOREIGN KEY ("changed_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "domain_events" ADD CONSTRAINT "domain_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "audit_logs" ADD CONSTRAINT "audit_logs_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
-- Una proyección no es histórico: se borra con su torneo y se reconstruye
ALTER TABLE "tournament_summaries" ADD CONSTRAINT "tournament_summaries_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "tournaments"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- Inmutabilidad: nadie actualiza ni borra la bitácora ni el historial de resultados (RN-18)
CREATE FUNCTION reject_row_mutation() RETURNS trigger LANGUAGE plpgsql AS $$
BEGIN
  RAISE EXCEPTION 'La tabla % es de solo inserción', TG_TABLE_NAME;
END;
$$;

CREATE TRIGGER "audit_logs_immutable" BEFORE UPDATE OR DELETE ON "audit_logs"
  FOR EACH ROW EXECUTE FUNCTION reject_row_mutation();

CREATE TRIGGER "game_result_history_immutable" BEFORE UPDATE OR DELETE ON "game_result_history"
  FOR EACH ROW EXECUTE FUNCTION reject_row_mutation();
