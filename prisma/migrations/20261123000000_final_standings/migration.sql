-- Clasificación final congelada al finalizar el torneo (solo inserción)

-- CreateTable
CREATE TABLE "final_standings" (
    "tournament_id" UUID NOT NULL,
    "player_id" UUID NOT NULL,
    "position" INTEGER NOT NULL,
    "points" DECIMAL(5,1) NOT NULL,
    "tiebreaks" JSONB NOT NULL DEFAULT '{}',
    "created_at" TIMESTAMPTZ(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "final_standings_pkey" PRIMARY KEY ("tournament_id", "player_id"),
    CONSTRAINT "final_standings_values_chk" CHECK ("position" >= 1 AND "points" >= 0)
);

-- CreateIndex
CREATE INDEX "final_standings_tournament_id_position_idx" ON "final_standings"("tournament_id", "position");

-- AddForeignKey: la clasificación de un torneo finalizado es histórico y no se borra con él ni con sus jugadores (RN-18)
ALTER TABLE "final_standings" ADD CONSTRAINT "final_standings_tournament_id_fkey" FOREIGN KEY ("tournament_id") REFERENCES "tournaments"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
ALTER TABLE "final_standings" ADD CONSTRAINT "final_standings_player_id_fkey" FOREIGN KEY ("player_id") REFERENCES "players"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- Inmutabilidad: nadie actualiza ni borra la copia final (reutiliza la función de la bitácora)
CREATE TRIGGER "final_standings_immutable" BEFORE UPDATE OR DELETE ON "final_standings"
  FOR EACH ROW EXECUTE FUNCTION reject_row_mutation();
