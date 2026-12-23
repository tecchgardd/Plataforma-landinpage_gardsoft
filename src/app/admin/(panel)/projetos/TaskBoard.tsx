"use client";

import { useRouter } from "next/navigation";
import { useEffect, useState, useTransition, type DragEvent, type FormEvent } from "react";
import Avatar from "@/components/admin/Avatar";
import { DONE_STATUS, taskPriorities, taskStatuses } from "@/lib/project-tasks";
import { createTask, deleteTask, moveTask, updateTask, type TaskInput, type TaskResult } from "../../_actions/projects";

type Person = { id: string; name: string; image: string | null };

export type TaskItem = {
  id: string;
  title: string;
  description: string | null;
  status: string;
  priority: string;
  assignee: Person | null;
  /** "2026-12-30" */
  dueDate: string | null;
};

type Draft = { title: string; description: string; status: string; priority: string; assigneeId: string; dueDate: string };

const emptyDraft = (status = "a_fazer", assigneeId = ""): Draft => ({ title: "", description: "", status, priority: "media", assigneeId, dueDate: "" });
const toInput = (d: Draft): TaskInput => ({ ...d, assigneeId: d.assigneeId || null, dueDate: d.dueDate || null });
const shortDue = (iso: string) =>
  new Date(`${iso}T00:00:00Z`).toLocaleDateString("pt-BR", { day: "2-digit", month: "short", timeZone: "UTC" }).replace(".", "");
const firstName = (name: string) => name.split(" ")[0];

/**
 * Tarefas do projeto em um mini-quadro por status (A fazer → Concluído):
 * crie com responsável, prazo e prioridade, arraste entre colunas e filtre por pessoa.
 */
export default function TaskBoard({
  projectId,
  tasks,
  team,
  me,
  today,
  canEdit,
}: {
  projectId: string;
  tasks: TaskItem[];
  team: Person[];
  me: string;
  today: string;
  canEdit: boolean;
}) {
  const router = useRouter();
  const [items, setItems] = useState(tasks);
  const [filter, setFilter] = useState<string>("all");
  const [draft, setDraft] = useState<Draft>(() => emptyDraft());
  const [showMore, setShowMore] = useState(false);
  const [editing, setEditing] = useState<{ id: string; draft: Draft } | null>(null);
  const [dragging, setDragging] = useState<string | null>(null);
  const [over, setOver] = useState<{ status: string; index: number } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  useEffect(() => setItems(tasks), [tasks]);

  const visible = (t: TaskItem) =>
    filter === "all" ? true : filter === "none" ? !t.assignee : t.assignee?.id === (filter === "me" ? me : filter);
  const done = items.filter((t) => t.status === DONE_STATUS).length;
  const mine = items.filter((t) => t.assignee?.id === me && t.status !== DONE_STATUS).length;

  function run(action: () => Promise<TaskResult>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result.error) {
        setError(result.error);
        setItems(tasks);
      } else after?.();
      router.refresh();
    });
  }

  function add(event: FormEvent) {
    event.preventDefault();
    if (!draft.title.trim()) return;
    const input = toInput(draft);
    const assignee = team.find((u) => u.id === draft.assigneeId) ?? null;
    setItems((prev) => [
      ...prev,
      { id: `tmp-${Date.now()}`, title: draft.title.trim(), description: draft.description.trim() || null, status: draft.status, priority: draft.priority, assignee, dueDate: draft.dueDate || null },
    ]);
    // Mantém responsável e status para lançar várias tarefas seguidas.
    setDraft({ ...emptyDraft(draft.status, draft.assigneeId), priority: draft.priority });
    run(() => createTask(projectId, input));
  }

  function save(id: string, next: Draft) {
    if (!next.title.trim()) return setError("Dê um título para a tarefa.");
    const assignee = team.find((u) => u.id === next.assigneeId) ?? null;
    setItems((prev) =>
      prev.map((t) =>
        t.id === id
          ? { ...t, title: next.title.trim(), description: next.description.trim() || null, status: next.status, priority: next.priority, assignee, dueDate: next.dueDate || null }
          : t,
      ),
    );
    setEditing(null);
    run(() => updateTask(id, toInput(next)));
  }

  function remove(id: string, title: string) {
    if (!window.confirm(`Excluir a tarefa "${title}"?`)) return;
    setItems((prev) => prev.filter((t) => t.id !== id));
    setEditing(null);
    run(() => deleteTask(id));
  }

  function dropIndex(event: DragEvent<HTMLElement>, status: string) {
    let index = 0;
    for (const el of event.currentTarget.querySelectorAll<HTMLElement>("[data-task]")) {
      if (el.dataset.task === dragging) continue;
      const rect = el.getBoundingClientRect();
      if (event.clientY > rect.top + rect.height / 2) index++;
    }
    return { status, index };
  }

  function drop(status: string) {
    if (!dragging || !over) return;
    const id = dragging;
    const rest = items.filter((t) => t.id !== id);
    const column = rest.filter((t) => t.status === status);
    // Com filtro ativo, o índice é entre as tarefas visíveis: converte para a posição na coluna inteira.
    const anchor = column.filter(visible)[over.index];
    const index = anchor ? column.indexOf(anchor) : column.length;
    setItems(() => {
      const task = items.find((t) => t.id === id);
      if (!task) return items;
      const at = anchor ? rest.indexOf(anchor) : rest.length;
      return [...rest.slice(0, at), { ...task, status }, ...rest.slice(at)];
    });
    setDragging(null);
    setOver(null);
    run(() => moveTask(id, status, index));
  }

  const draftFields = (d: Draft, set: (d: Draft) => void, idPrefix: string) => (
    <>
      <label className="adm-todo-field">
        <span>Responsável</span>
        <select id={`${idPrefix}-assignee`} value={d.assigneeId} onChange={(e) => set({ ...d, assigneeId: e.target.value })}>
          <option value="">Sem responsável</option>
          {team.map((u) => (
            <option key={u.id} value={u.id}>
              {u.name}
              {u.id === me ? " (eu)" : ""}
            </option>
          ))}
        </select>
      </label>
      <label className="adm-todo-field">
        <span>Status</span>
        <select value={d.status} onChange={(e) => set({ ...d, status: e.target.value })}>
          {taskStatuses.map((s) => (
            <option key={s.id} value={s.id}>
              {s.label}
            </option>
          ))}
        </select>
      </label>
      <label className="adm-todo-field">
        <span>Prioridade</span>
        <select value={d.priority} onChange={(e) => set({ ...d, priority: e.target.value })}>
          {taskPriorities.map((p) => (
            <option key={p.id} value={p.id}>
              {p.label}
            </option>
          ))}
        </select>
      </label>
      <label className="adm-todo-field">
        <span>Prazo</span>
        <input type="date" value={d.dueDate} onChange={(e) => set({ ...d, dueDate: e.target.value })} />
      </label>
    </>
  );

  return (
    <div className={`adm-todos ${pending ? "is-saving" : ""}`}>
      <div className="adm-todos-top">
        {items.length > 0 && (
          <div className="adm-progress" aria-label={`${done} de ${items.length} concluídas`}>
            <span style={{ width: `${(done / items.length) * 100}%` }} />
            <small>
              {done}/{items.length}
            </small>
          </div>
        )}
        <div className="adm-todos-filter" role="group" aria-label="Filtrar tarefas por responsável">
          <button type="button" className={filter === "all" ? "on" : ""} onClick={() => setFilter("all")}>
            Todas
          </button>
          <button type="button" className={filter === "me" ? "on" : ""} onClick={() => setFilter("me")}>
            Minhas{mine > 0 && <b>{mine}</b>}
          </button>
          <select
            aria-label="Responsável"
            value={filter === "all" || filter === "me" ? "" : filter}
            onChange={(e) => setFilter(e.target.value || "all")}
            className={filter !== "all" && filter !== "me" ? "on" : ""}
          >
            <option value="">Por pessoa…</option>
            <option value="none">Sem responsável</option>
            {team.map((u) => (
              <option key={u.id} value={u.id}>
                {u.name}
              </option>
            ))}
          </select>
        </div>
      </div>

      {canEdit && (
        <form className="adm-todo-new" onSubmit={add}>
          <div className="adm-todo-new-row">
            <input
              value={draft.title}
              onChange={(e) => setDraft({ ...draft, title: e.target.value })}
              placeholder="Nova tarefa (ex.: Configurar domínio)"
              aria-label="Título da nova tarefa"
              maxLength={200}
            />
            <select aria-label="Responsável" value={draft.assigneeId} onChange={(e) => setDraft({ ...draft, assigneeId: e.target.value })}>
              <option value="">Sem responsável</option>
              {team.map((u) => (
                <option key={u.id} value={u.id}>
                  {u.name}
                  {u.id === me ? " (eu)" : ""}
                </option>
              ))}
            </select>
            <button type="button" className="adm-btn ghost small" aria-expanded={showMore} onClick={() => setShowMore((v) => !v)}>
              {showMore ? "Menos" : "Mais opções"}
            </button>
            <button type="submit" className="adm-btn small" disabled={!draft.title.trim()}>
              Adicionar
            </button>
          </div>
          {showMore && (
            <div className="adm-todo-new-more">
              {draftFields(draft, setDraft, "new")}
              <label className="adm-todo-field wide">
                <span>Detalhes</span>
                <textarea rows={2} maxLength={4000} value={draft.description} onChange={(e) => setDraft({ ...draft, description: e.target.value })} />
              </label>
            </div>
          )}
        </form>
      )}

      {error && (
        <p className="adm-msg error" role="alert">
          {error}
        </p>
      )}

      <div className="adm-todo-board">
        {taskStatuses.map((status) => {
          const column = items.filter((t) => t.status === status.id && visible(t));
          const isOver = over?.status === status.id;
          return (
            <section
              key={status.id}
              className={`adm-todo-col s-${status.id} ${isOver ? "over" : ""}`}
              aria-label={status.label}
              onDragOver={(e) => {
                if (!dragging) return;
                e.preventDefault();
                const next = dropIndex(e, status.id);
                if (next.status !== over?.status || next.index !== over?.index) setOver(next);
              }}
              onDragLeave={(e) => {
                if (!e.currentTarget.contains(e.relatedTarget as Node)) setOver((o) => (o?.status === status.id ? null : o));
              }}
              onDrop={(e) => {
                e.preventDefault();
                drop(status.id);
              }}
            >
              <header>
                <span className="dot" aria-hidden="true" />
                <strong>{status.label}</strong>
                <span className="count">{column.length}</span>
              </header>
              <ul>
                {column.map((t, i) => {
                  const late = Boolean(t.dueDate && t.dueDate < today && t.status !== DONE_STATUS);
                  const isEditing = editing?.id === t.id;
                  return (
                    <li
                      key={t.id}
                      data-task={t.id}
                      className={`adm-todo p-${t.priority} ${dragging === t.id ? "dragging" : ""} ${isOver && over?.index === i ? "drop-before" : ""} ${isEditing ? "editing" : ""}`}
                      draggable={canEdit && !isEditing && !t.id.startsWith("tmp-")}
                      onDragStart={(e) => {
                        e.dataTransfer.effectAllowed = "move";
                        e.dataTransfer.setData("text/plain", t.id);
                        setDragging(t.id);
                      }}
                      onDragEnd={() => {
                        setDragging(null);
                        setOver(null);
                      }}
                    >
                      {isEditing ? (
                        <form
                          className="adm-todo-edit"
                          onSubmit={(e) => {
                            e.preventDefault();
                            save(t.id, editing.draft);
                          }}
                          onKeyDown={(e) => {
                            if (e.key === "Escape") {
                              e.stopPropagation();
                              setEditing(null);
                            }
                          }}
                        >
                          <input
                            autoFocus
                            aria-label="Título"
                            value={editing.draft.title}
                            maxLength={200}
                            onChange={(e) => setEditing({ id: t.id, draft: { ...editing.draft, title: e.target.value } })}
                          />
                          <textarea
                            aria-label="Detalhes"
                            placeholder="Detalhes (opcional)"
                            rows={2}
                            maxLength={4000}
                            value={editing.draft.description}
                            onChange={(e) => setEditing({ id: t.id, draft: { ...editing.draft, description: e.target.value } })}
                          />
                          {draftFields(editing.draft, (d) => setEditing({ id: t.id, draft: d }), `edit-${t.id}`)}
                          <div className="adm-todo-edit-actions">
                            <button type="submit" className="adm-btn small">
                              Salvar
                            </button>
                            <button type="button" className="adm-btn ghost small" onClick={() => setEditing(null)}>
                              Cancelar
                            </button>
                            <button type="button" className="adm-todo-delete" onClick={() => remove(t.id, t.title)}>
                              Excluir
                            </button>
                          </div>
                        </form>
                      ) : (
                        <button
                          type="button"
                          className="adm-todo-open"
                          disabled={!canEdit || t.id.startsWith("tmp-")}
                          onClick={() =>
                            setEditing({
                              id: t.id,
                              draft: {
                                title: t.title,
                                description: t.description ?? "",
                                status: t.status,
                                priority: t.priority,
                                assigneeId: t.assignee?.id ?? "",
                                dueDate: t.dueDate ?? "",
                              },
                            })
                          }
                        >
                          <span className="adm-todo-title">{t.title}</span>
                          {t.description && <span className="adm-todo-desc">{t.description}</span>}
                          <span className="adm-todo-meta">
                            {t.assignee ? (
                              <span className="adm-owner" title={t.assignee.name}>
                                <Avatar name={t.assignee.name} image={t.assignee.image} size={20} />
                                {firstName(t.assignee.name)}
                              </span>
                            ) : (
                              <span className="adm-owner none">Sem responsável</span>
                            )}
                            {t.dueDate && (
                              <span className={`adm-todo-due ${late ? "late" : ""}`} title={late ? "Prazo vencido" : "Prazo"}>
                                {late ? "⚠" : "📅"} {shortDue(t.dueDate)}
                              </span>
                            )}
                            {t.priority !== "media" && (
                              <span className={`adm-todo-prio p-${t.priority}`}>{t.priority === "alta" ? "Alta" : "Baixa"}</span>
                            )}
                          </span>
                        </button>
                      )}
                    </li>
                  );
                })}
                {isOver && over?.index === column.length && <li className="adm-todo-drop" aria-hidden="true" />}
              </ul>
              {column.length === 0 && !isOver && <p className="adm-todo-empty">{canEdit ? "Arraste uma tarefa para cá" : "Nenhuma tarefa"}</p>}
            </section>
          );
        })}
      </div>
    </div>
  );
}
