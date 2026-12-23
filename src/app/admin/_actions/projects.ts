"use server";

import { revalidatePath } from "next/cache";
import { redirect } from "next/navigation";
import { z } from "zod";
import { prisma, toDbDate } from "@/lib/prisma";
import { getAccess, requireAccess } from "@/lib/access";
import { logActivity } from "@/lib/activity";
import { detectFile, MAX_FILE_BYTES, UPLOAD_CHUNK_BYTES } from "@/lib/files";
import { DONE_STATUS, isTaskPriority, isTaskStatus, statusLabel } from "@/lib/project-tasks";
import { firstError, formObject, optionalDate, optionalText, optionalUuid, type FormState } from "@/lib/admin/form";

const optionalUrl = z
  .string()
  .trim()
  .refine((v) => !v || z.url().safeParse(v).success, "Link inválido: use o endereço completo, com https://")
  .transform((v) => v || null);

const projectSchema = z.object({
  name: z.string().trim().min(2, "Informe o nome do projeto.").max(120),
  clientId: optionalUuid,
  ownerId: optionalText(60),
  service: optionalText(60),
  stage: z.string().trim().min(1, "Escolha a coluna do quadro.").max(60),
  startDate: optionalDate,
  dueDate: optionalDate,
  description: optionalText(20000),
  url: optionalUrl,
  githubUrl: optionalUrl,
  previewUrl: optionalUrl,
  designUrl: optionalUrl,
  docsUrl: optionalUrl,
  notes: optionalText(4000),
});

const refresh = () => revalidatePath("/admin", "layout");
/** Nome de cada coluna do quadro (as colunas são configuráveis, então vêm do banco). */
async function columnNames() {
  const columns = await prisma.projectColumn.findMany({ select: { id: true, name: true } });
  const names = new Map(columns.map((c) => [c.id, c.name]));
  return (id: string) => names.get(id) ?? id;
}

async function systemNote(projectId: string, author: string, text: string) {
  await prisma.projectNote.create({ data: { projectId, author, text, kind: "sistema" } });
}

export async function saveProject(id: string | null, _: FormState, formData: FormData): Promise<FormState> {
  const user = await requireAccess("projetos", 2);
  const parsed = projectSchema.safeParse(formObject(formData));
  if (!parsed.success) return { error: firstError(parsed.error) };
  // Valores ficam só no orçamento vinculado ao projeto.
  const { startDate, dueDate, ...rest } = parsed.data;
  const data = { ...rest, startDate: toDbDate(startDate), dueDate: toDbDate(dueDate) };
  const stageLabel = await columnNames();
  if (!(await prisma.projectColumn.findUnique({ where: { id: data.stage }, select: { id: true } }))) {
    return { error: "Essa coluna do quadro não existe mais. Recarregue a página e escolha outra." };
  }

  if (id) {
    const before = await prisma.project.findUnique({ where: { id }, select: { stage: true } });
    await prisma.project.update({ where: { id }, data });
    if (before && before.stage !== data.stage) {
      await systemNote(id, user.name, `Moveu de "${stageLabel(before.stage)}" para "${stageLabel(data.stage)}".`);
    }
    await logActivity(user, "editou", "projeto", `Editou o projeto ${data.name}`, id);
    refresh();
    return { success: "Projeto atualizado." };
  }

  const last = await prisma.project.aggregate({ where: { stage: data.stage }, _max: { position: true } });
  const created = await prisma.project.create({
    data: { ...data, ownerId: data.ownerId ?? user.id, position: (last._max.position ?? -1) + 1 },
    select: { id: true },
  });
  await systemNote(created.id, user.name, "Projeto criado.");
  await logActivity(user, "criou", "projeto", `Criou o projeto ${data.name}`, created.id);
  refresh();
  redirect(`/admin/projetos?projeto=${created.id}`);
}

/** Arrastar e soltar no quadro: coloca o card na coluna `stage`, na posição `index`. */
export async function moveProjectTo(id: string, stage: string, index: number) {
  const user = await requireAccess("projetos", 2);
  const target = await prisma.projectColumn.findUnique({ where: { id: stage }, select: { id: true } });
  if (!target) return;
  const project = await prisma.project.findUnique({ where: { id }, select: { stage: true, name: true } });
  if (!project) return;
  const stageLabel = await columnNames();

  const column = await prisma.project.findMany({
    where: { stage: target.id, NOT: { id } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  const order = column.map((c) => c.id);
  order.splice(Math.max(0, Math.min(index, order.length)), 0, id);
  await prisma.$transaction(
    order.map((pid, position) =>
      prisma.project.update({ where: { id: pid }, data: pid === id ? { stage: target.id, position } : { position } }),
    ),
  );

  if (project.stage !== target.id) {
    await systemNote(id, user.name, `Moveu de "${stageLabel(project.stage)}" para "${stageLabel(target.id)}".`);
    await logActivity(user, "moveu", "projeto", `Moveu ${project.name} para "${stageLabel(target.id)}"`, id);
  }
  refresh();
}

/** Exclui o projeto com tarefas, atualizações e anexos, sem sair da tela (barra de projetos). */
export async function removeProject(id: string) {
  const user = await requireAccess("projetos", 3);
  const project = await prisma.project.findUnique({ where: { id }, select: { name: true } });
  await prisma.project.deleteMany({ where: { id } });
  if (project) await logActivity(user, "excluiu", "projeto", `Excluiu o projeto ${project.name}`, id);
  refresh();
}

export async function deleteProject(id: string) {
  await removeProject(id);
  redirect("/admin/projetos");
}

/** Arquiva (some do quadro e da barra) ou desarquiva o projeto; nada é apagado. */
export async function archiveProject(id: string, archived: boolean) {
  const user = await requireAccess("projetos", 2);
  const project = await prisma.project.findUnique({ where: { id }, select: { name: true } });
  if (!project) return;
  await prisma.project.update({ where: { id }, data: { archivedAt: archived ? new Date() : null } });
  await systemNote(id, user.name, archived ? "Projeto arquivado." : "Projeto desarquivado.");
  await logActivity(user, archived ? "arquivou" : "desarquivou", "projeto", `${archived ? "Arquivou" : "Desarquivou"} o projeto ${project.name}`, id);
  refresh();
}

/** Arquiva pelo modal: fecha o projeto e volta para a lista (ele não aparece mais nela). */
export async function archiveProjectAndClose(id: string) {
  await archiveProject(id, true);
  redirect("/admin/projetos");
}

/* ---------- colunas do quadro ---------- */

export type ColumnResult = { error?: string };

const columnSchema = z.object({
  name: z.string().trim().min(1, "Dê um nome para a coluna.").max(40, "Use um nome com até 40 caracteres."),
  wipLimit: z.number().int().min(1, "O limite WIP precisa ser pelo menos 1.").max(99).nullable(),
  done: z.boolean(),
});

/** Nova coluna no fim do quadro (ou logo depois de `afterId`). */
export async function createColumn(name: string, afterId?: string): Promise<ColumnResult> {
  const user = await requireAccess("projetos", 2);
  const parsed = columnSchema.shape.name.safeParse(name);
  if (!parsed.success) return { error: firstError(parsed.error) };
  const columns = await prisma.projectColumn.findMany({ orderBy: [{ position: "asc" }, { createdAt: "asc" }], select: { id: true } });
  if (columns.length >= 20) return { error: "O quadro aceita no máximo 20 colunas." };
  const after = afterId ? columns.findIndex((c) => c.id === afterId) : -1;
  const at = after >= 0 ? after + 1 : columns.length;
  const order = columns.map((c) => c.id);
  await prisma.$transaction(async (tx) => {
    const created = await tx.projectColumn.create({ data: { name: parsed.data, position: at }, select: { id: true } });
    order.splice(at, 0, created.id);
    for (const [position, cid] of order.entries()) {
      await tx.projectColumn.update({ where: { id: cid }, data: { position } });
    }
  });
  await logActivity(user, "criou", "projeto", `Criou a coluna "${parsed.data}" no quadro de projetos`);
  refresh();
  return {};
}

/** Renomeia a coluna, define o limite WIP e se ela é a coluna de entrega. */
export async function updateColumn(id: string, input: { name: string; wipLimit: number | null; done: boolean }): Promise<ColumnResult> {
  const user = await requireAccess("projetos", 2);
  const parsed = columnSchema.safeParse(input);
  if (!parsed.success) return { error: firstError(parsed.error) };
  const before = await prisma.projectColumn.findUnique({ where: { id }, select: { name: true } });
  if (!before) return { error: "Coluna não encontrada. Recarregue a página." };
  await prisma.projectColumn.update({ where: { id }, data: parsed.data });
  const renamed = before.name !== parsed.data.name ? ` (antes "${before.name}")` : "";
  await logActivity(user, "editou", "projeto", `Editou a coluna "${parsed.data.name}"${renamed} do quadro de projetos`);
  refresh();
  return {};
}

/** Nova ordem das colunas, da esquerda para a direita (lista com todas as colunas). */
export async function reorderColumns(ids: string[]): Promise<ColumnResult> {
  await requireAccess("projetos", 2);
  const current = await prisma.projectColumn.findMany({ select: { id: true } });
  const known = new Set(current.map((c) => c.id));
  if (ids.length !== known.size || new Set(ids).size !== ids.length || !ids.every((cid) => known.has(cid))) {
    return { error: "O quadro mudou enquanto você organizava. Recarregue a página." };
  }
  await prisma.$transaction(ids.map((cid, position) => prisma.projectColumn.update({ where: { id: cid }, data: { position } })));
  refresh();
  return {};
}

/** Exclui a coluna; os projetos dela vão para o fim da coluna `moveTo`. */
export async function deleteColumn(id: string, moveTo: string): Promise<ColumnResult> {
  const user = await requireAccess("projetos", 3);
  if (id === moveTo) return { error: "Escolha outra coluna para receber os projetos." };
  const [column, target] = await Promise.all([
    prisma.projectColumn.findUnique({ where: { id }, select: { name: true, projects: { select: { id: true }, orderBy: [{ position: "asc" }, { createdAt: "asc" }] } } }),
    prisma.projectColumn.findUnique({ where: { id: moveTo }, select: { name: true } }),
  ]);
  if (!column || !target) return { error: "Coluna não encontrada. Recarregue a página." };

  const last = await prisma.project.aggregate({ where: { stage: moveTo }, _max: { position: true } });
  const start = (last._max.position ?? -1) + 1;
  await prisma.$transaction([
    ...column.projects.map((p, i) => prisma.project.update({ where: { id: p.id }, data: { stage: moveTo, position: start + i } })),
    prisma.projectColumn.delete({ where: { id } }),
  ]);
  for (const p of column.projects) {
    await systemNote(p.id, user.name, `A coluna "${column.name}" foi excluída: projeto movido para "${target.name}".`);
  }
  const moved = column.projects.length ? ` e moveu ${column.projects.length} projeto(s) para "${target.name}"` : "";
  await logActivity(user, "excluiu", "projeto", `Excluiu a coluna "${column.name}" do quadro de projetos${moved}`);
  refresh();
  return {};
}

/* ---------- tarefas ---------- */

export type TaskResult = { error?: string };

const taskSchema = z.object({
  title: z.string().trim().min(1, "Dê um título para a tarefa.").max(200, "Use um título com até 200 caracteres."),
  description: z
    .string()
    .trim()
    .max(4000)
    .transform((v) => v || null),
  status: z.string().refine(isTaskStatus, "Status inválido."),
  priority: z.string().refine(isTaskPriority, "Prioridade inválida."),
  assigneeId: z
    .string()
    .trim()
    .max(60)
    .nullable()
    .transform((v) => v || null),
  dueDate: z
    .string()
    .trim()
    .nullable()
    .refine((v) => !v || /^\d{4}-\d{2}-\d{2}$/.test(v), "Prazo inválido.")
    .transform((v) => v || null),
});

export type TaskInput = z.input<typeof taskSchema>;

async function assigneeExists(id: string | null) {
  return !id || Boolean(await prisma.user.findUnique({ where: { id }, select: { id: true } }));
}

/** Nova tarefa no fim da coluna de status escolhida. */
export async function createTask(projectId: string, input: TaskInput): Promise<TaskResult> {
  const user = await requireAccess("projetos", 2);
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) return { error: firstError(parsed.error) };
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { name: true } });
  if (!project) return { error: "Projeto não encontrado. Recarregue a página." };
  if (!(await assigneeExists(parsed.data.assigneeId))) return { error: "Responsável não encontrado." };

  const { dueDate, ...data } = parsed.data;
  const last = await prisma.projectTask.aggregate({ where: { projectId, status: data.status }, _max: { position: true } });
  await prisma.projectTask.create({
    data: {
      ...data,
      projectId,
      dueDate: toDbDate(dueDate),
      done: data.status === DONE_STATUS,
      position: (last._max.position ?? -1) + 1,
    },
  });
  await logActivity(user, "criou", "projeto", `Criou a tarefa "${data.title}" em ${project.name}`, projectId);
  refresh();
  return {};
}

/** Edita título, detalhes, status, prioridade, responsável e prazo. */
export async function updateTask(id: string, input: TaskInput): Promise<TaskResult> {
  const user = await requireAccess("projetos", 2);
  const parsed = taskSchema.safeParse(input);
  if (!parsed.success) return { error: firstError(parsed.error) };
  const before = await prisma.projectTask.findUnique({
    where: { id },
    select: { status: true, projectId: true, project: { select: { name: true } } },
  });
  if (!before) return { error: "Tarefa não encontrada. Recarregue a página." };
  if (!(await assigneeExists(parsed.data.assigneeId))) return { error: "Responsável não encontrado." };

  const { dueDate, ...data } = parsed.data;
  const moved = before.status !== data.status;
  const position = moved
    ? ((await prisma.projectTask.aggregate({ where: { projectId: before.projectId, status: data.status }, _max: { position: true } }))._max
        .position ?? -1) + 1
    : undefined;
  await prisma.projectTask.update({
    where: { id },
    data: { ...data, dueDate: toDbDate(dueDate), done: data.status === DONE_STATUS, ...(position !== undefined && { position }) },
  });
  if (moved) await taskMoved(user, before.projectId, before.project.name, data.title, before.status, data.status);
  refresh();
  return {};
}

async function taskMoved(user: { name: string; id: string }, projectId: string, projectName: string, title: string, from: string, to: string) {
  await systemNote(projectId, user.name, `Tarefa "${title}": ${statusLabel(from)} → ${statusLabel(to)}.`);
  if (to === DONE_STATUS) await logActivity(user, "concluiu", "projeto", `Concluiu "${title}" em ${projectName}`, projectId);
}

/** Arrastar e soltar no mini-quadro: coloca a tarefa no status `status`, na posição `index`. */
export async function moveTask(id: string, status: string, index: number): Promise<TaskResult> {
  const user = await requireAccess("projetos", 2);
  if (!isTaskStatus(status)) return { error: "Status inválido." };
  const task = await prisma.projectTask.findUnique({
    where: { id },
    select: { title: true, status: true, projectId: true, project: { select: { name: true } } },
  });
  if (!task) return { error: "Tarefa não encontrada. Recarregue a página." };

  const column = await prisma.projectTask.findMany({
    where: { projectId: task.projectId, status, NOT: { id } },
    orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    select: { id: true },
  });
  const order = column.map((t) => t.id);
  order.splice(Math.max(0, Math.min(Math.trunc(index) || 0, order.length)), 0, id);
  await prisma.$transaction(
    order.map((tid, position) =>
      prisma.projectTask.update({
        where: { id: tid },
        data: tid === id ? { status, done: status === DONE_STATUS, position } : { position },
      }),
    ),
  );
  if (task.status !== status) await taskMoved(user, task.projectId, task.project.name, task.title, task.status, status);
  refresh();
  return {};
}

export async function deleteTask(id: string): Promise<TaskResult> {
  const user = await requireAccess("projetos", 2);
  const task = await prisma.projectTask.findUnique({ where: { id }, select: { title: true, projectId: true, project: { select: { name: true } } } });
  if (!task) return {};
  await prisma.projectTask.delete({ where: { id } });
  await logActivity(user, "excluiu", "projeto", `Excluiu a tarefa "${task.title}" de ${task.project.name}`, task.projectId);
  refresh();
  return {};
}

/* ---------- envolvidos ---------- */

export async function addProjectMember(projectId: string, userId: string) {
  const user = await requireAccess("projetos", 2);
  const [project, member] = await Promise.all([
    prisma.project.findUnique({ where: { id: projectId }, select: { name: true } }),
    prisma.user.findUnique({ where: { id: userId }, select: { name: true } }),
  ]);
  if (!project || !member) return;
  await prisma.projectMember.upsert({ where: { projectId_userId: { projectId, userId } }, create: { projectId, userId }, update: {} });
  await systemNote(projectId, user.name, `Adicionou ${member.name} ao projeto.`);
  await logActivity(user, "editou", "projeto", `Adicionou ${member.name} ao projeto ${project.name}`, projectId);
  refresh();
}

export async function removeProjectMember(projectId: string, userId: string) {
  const user = await requireAccess("projetos", 2);
  const member = await prisma.projectMember.findUnique({
    where: { projectId_userId: { projectId, userId } },
    select: { user: { select: { name: true } }, project: { select: { name: true } } },
  });
  if (!member) return;
  await prisma.projectMember.delete({ where: { projectId_userId: { projectId, userId } } });
  await systemNote(projectId, user.name, `Removeu ${member.user.name} do projeto.`);
  await logActivity(user, "editou", "projeto", `Removeu ${member.user.name} do projeto ${member.project.name}`, projectId);
  refresh();
}

/* ---------- anotações ---------- */

export type NoteResult = { error?: string };

export async function addNote(projectId: string, text: string): Promise<NoteResult> {
  const user = await requireAccess("projetos", 2);
  const clean = text.trim();
  if (!clean) return { error: "Escreva a anotação." };
  if (clean.length > 4000) return { error: "Use até 4.000 caracteres." };
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { name: true } });
  if (!project) return { error: "Projeto não encontrado." };
  await prisma.projectNote.create({ data: { projectId, text: clean, author: user.name, authorId: user.id } });
  await logActivity(user, "comentou", "projeto", `Registrou uma anotação em ${project.name}`, projectId);
  refresh();
  return {};
}

/** Só quem escreveu (ou quem pode excluir no módulo) mexe no texto da anotação. */
async function ownNote(id: string) {
  const access = await getAccess();
  const user = await requireAccess("projetos", 2);
  const note = await prisma.projectNote.findFirst({ where: { id, kind: "nota" }, select: { authorId: true } });
  if (!note) return null;
  const mine = note.authorId === user.id || (access?.level("projetos") ?? 0) >= 3;
  return mine ? user : null;
}

export async function updateNote(id: string, text: string): Promise<NoteResult> {
  const clean = text.trim();
  if (!clean) return { error: "A anotação não pode ficar vazia." };
  if (clean.length > 4000) return { error: "Use até 4.000 caracteres." };
  if (!(await ownNote(id))) return { error: "Só quem escreveu pode editar esta anotação." };
  await prisma.projectNote.update({ where: { id }, data: { text: clean, editedAt: new Date() } });
  refresh();
  return {};
}

export async function pinNote(id: string, pinned: boolean) {
  await requireAccess("projetos", 2);
  await prisma.projectNote.updateMany({ where: { id, kind: "nota" }, data: { pinned } });
  refresh();
}

export async function deleteNote(id: string): Promise<NoteResult> {
  if (!(await ownNote(id))) return { error: "Só quem escreveu pode excluir esta anotação." };
  await prisma.projectNote.deleteMany({ where: { id, kind: "nota" } });
  refresh();
  return {};
}

/* ---------- documentação ---------- */

/**
 * Envio em partes: a Vercel aceita no máximo 4,5 MB por requisição, então cada arquivo (até 10 MB)
 * sobe em pedaços. A primeira parte cria o registro (incompleto) e as demais são somadas no banco.
 */
export type UploadResult = { error?: string; fileId?: string };

const chunkOf = (formData: FormData) => {
  const chunk = formData.get("chunk");
  return chunk instanceof Blob && chunk.size > 0 && chunk.size <= UPLOAD_CHUNK_BYTES + 1024 ? chunk : null;
};

export async function startProjectUpload(projectId: string, name: string, size: number, formData: FormData): Promise<UploadResult> {
  await requireAccess("projetos", 2);
  const chunk = chunkOf(formData);
  if (!chunk) return { error: "Falha ao ler o arquivo." };
  if (!Number.isInteger(size) || size <= 0) return { error: "Arquivo vazio." };
  if (size > MAX_FILE_BYTES) return { error: "Cada arquivo pode ter no máximo 10 MB." };
  const project = await prisma.project.findUnique({ where: { id: projectId }, select: { id: true } });
  if (!project) return { error: "Projeto não encontrado." };

  const bytes = Buffer.from(await chunk.arrayBuffer());
  const mime = detectFile(bytes, name);
  if (!mime) return { error: "Formato não suportado. Envie PDF, imagem, XML, CSV, TXT, DOCX, XLSX ou ZIP." };

  // Envios interrompidos há mais de 1 hora são descartados.
  await prisma.projectFile.deleteMany({ where: { complete: false, createdAt: { lt: new Date(Date.now() - 3600_000) } } });
  const complete = bytes.length === size;
  const file = await prisma.projectFile.create({
    data: { projectId, name: name.slice(0, 160), mime, size, data: new Uint8Array(bytes), complete },
    select: { id: true },
  });
  if (complete) await fileDone(file.id);
  return { fileId: file.id };
}

export async function appendProjectUpload(fileId: string, formData: FormData): Promise<UploadResult> {
  await requireAccess("projetos", 2);
  const chunk = chunkOf(formData);
  if (!chunk) return { error: "Falha ao ler o arquivo." };
  const bytes = Buffer.from(await chunk.arrayBuffer());
  const updated = await prisma.$executeRaw`
    UPDATE "project_files" SET "data" = "data" || ${bytes}
    WHERE "id" = ${fileId}::uuid AND "complete" = false AND octet_length("data") + ${bytes.length} <= "size"`;
  if (updated !== 1) return { error: "O envio foi interrompido. Tente de novo." };
  const [row] = await prisma.$queryRaw<{ received: number; size: number }[]>`
    SELECT octet_length("data")::int AS received, "size" FROM "project_files" WHERE "id" = ${fileId}::uuid`;
  if (row && row.received === row.size) await fileDone(fileId);
  return { fileId };
}

/** Última parte recebida: libera o arquivo e registra no histórico. */
async function fileDone(fileId: string) {
  const user = await requireAccess("projetos", 2);
  const file = await prisma.projectFile.update({
    where: { id: fileId },
    data: { complete: true },
    select: { name: true, projectId: true, project: { select: { name: true } } },
  });
  await logActivity(user, "anexou", "projeto", `Anexou "${file.name}" ao projeto ${file.project.name}`, file.projectId);
}

/** Envio cancelado no meio: apaga a parte já recebida. */
export async function cancelProjectUpload(fileId: string) {
  await requireAccess("projetos", 2);
  await prisma.projectFile.deleteMany({ where: { id: fileId, complete: false } });
}

/** Fim do lote: atualiza a lista de arquivos uma vez só. */
export async function finishProjectUploads() {
  await requireAccess("projetos", 2);
  refresh();
}

export async function deleteProjectFile(fileId: string) {
  const user = await requireAccess("projetos", 2);
  const file = await prisma.projectFile.findUnique({ where: { id: fileId }, select: { projectId: true, name: true, label: true } });
  if (!file) return;
  await prisma.projectFile.delete({ where: { id: fileId } });
  await logActivity(user, "excluiu", "projeto", `Removeu o anexo "${file.label ?? file.name}"`, file.projectId);
  refresh();
}
