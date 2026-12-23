-- Tarefas do projeto: status (mini-quadro), responsável, prazo e prioridade.
ALTER TABLE "project_tasks" ADD COLUMN "description" TEXT,
ADD COLUMN "status" TEXT NOT NULL DEFAULT 'a_fazer',
ADD COLUMN "priority" TEXT NOT NULL DEFAULT 'media',
ADD COLUMN "assignee_id" TEXT,
ADD COLUMN "due_date" DATE,
ADD COLUMN "updated_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP;

-- Itens já marcados no checklist antigo vão para "Concluído".
UPDATE "project_tasks" SET "status" = 'feito' WHERE "done" = true;

-- DropIndex
DROP INDEX IF EXISTS "project_tasks_project_id_idx";

-- CreateIndex
CREATE INDEX "project_tasks_project_id_status_position_idx" ON "project_tasks"("project_id", "status", "position");
CREATE INDEX "project_tasks_assignee_id_idx" ON "project_tasks"("assignee_id");

-- AddForeignKey
ALTER TABLE "project_tasks" ADD CONSTRAINT "project_tasks_assignee_id_fkey" FOREIGN KEY ("assignee_id") REFERENCES "user"("id") ON DELETE SET NULL ON UPDATE CASCADE;
