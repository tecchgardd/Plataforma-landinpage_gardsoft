/** Status das tarefas de um projeto, na ordem das colunas do mini-quadro. */
export const taskStatuses = [
  { id: "a_fazer", label: "A fazer" },
  { id: "fazendo", label: "Em andamento" },
  { id: "revisao", label: "Em revisão" },
  { id: "feito", label: "Concluído" },
] as const;

export type TaskStatus = (typeof taskStatuses)[number]["id"];
export const DONE_STATUS: TaskStatus = "feito";

export const taskPriorities = [
  { id: "alta", label: "Alta" },
  { id: "media", label: "Média" },
  { id: "baixa", label: "Baixa" },
] as const;

export type TaskPriority = (typeof taskPriorities)[number]["id"];

export const isTaskStatus = (v: unknown): v is TaskStatus => taskStatuses.some((s) => s.id === v);
export const isTaskPriority = (v: unknown): v is TaskPriority => taskPriorities.some((p) => p.id === v);
export const statusLabel = (id: string) => taskStatuses.find((s) => s.id === id)?.label ?? id;
