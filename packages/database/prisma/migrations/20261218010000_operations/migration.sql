CREATE TABLE "Report" (
  "id" TEXT PRIMARY KEY,
  "battleId" TEXT NOT NULL,
  "reporterId" TEXT NOT NULL,
  "targetId" TEXT NOT NULL,
  "reason" TEXT NOT NULL,
  "created" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
  "decision" TEXT,
  "reviewed" TIMESTAMP(3),
  CHECK ("reporterId" <> "targetId"),
  FOREIGN KEY ("battleId", "targetId") REFERENCES "Record"("battleId", "playerId")
    ON UPDATE CASCADE ON DELETE RESTRICT,
  FOREIGN KEY ("battleId", "reporterId") REFERENCES "Record"("battleId", "playerId")
    ON UPDATE CASCADE ON DELETE RESTRICT
);
CREATE UNIQUE INDEX "Report_battleId_reporterId_targetId_key" ON "Report"("battleId", "reporterId", "targetId");
CREATE INDEX "Report_decision_created_idx" ON "Report"("decision", "created");

CREATE TABLE "Run" (
  "id" TEXT PRIMARY KEY,
  "started" TIMESTAMP(3) NOT NULL,
  "realm" BOOLEAN NOT NULL,
  "sects" TEXT[] NOT NULL,
  "disconnected" INTEGER NOT NULL,
  "outcome" TEXT NOT NULL,
  "failure" TEXT,
  "saves" INTEGER NOT NULL,
  "healing" INTEGER NOT NULL,
  "assists" INTEGER NOT NULL
);
CREATE INDEX "Run_started_idx" ON "Run"("started");
