"use client";

import { useRouter } from "next/navigation";
import { useOptimistic, useState, useTransition } from "react";
import Avatar from "@/components/admin/Avatar";
import Dropdown, { MenuAction, MenuLabel } from "@/components/admin/Dropdown";
import { addNote, addProjectMember, deleteNote, pinNote, removeProjectMember, updateNote } from "../../_actions/projects";

type Person = { id: string; name: string; image: string | null };

/* ---------- envolvidos ---------- */

/** Responsável + pessoas da equipe envolvidas no projeto. */
export function Members({
  projectId,
  owner,
  members,
  team,
  canEdit,
}: {
  projectId: string;
  owner: Person | null;
  members: Person[];
  team: Person[];
  canEdit: boolean;
}) {
  const [list, change] = useOptimistic(members, (state: Person[], action: { add?: Person; remove?: string }) =>
    action.add ? [...state, action.add] : state.filter((m) => m.id !== action.remove),
  );
  const [, startTransition] = useTransition();
  const available = team.filter((u) => u.id !== owner?.id && !list.some((m) => m.id === u.id));

  return (
    <div className="adm-members">
      <span className="adm-members-label">Envolvidos</span>
      <ul>
        {owner && (
          <li title={`${owner.name} · responsável`}>
            <Avatar name={owner.name} image={owner.image} size={26} />
            <span>{owner.name.split(" ")[0]}</span>
            <small>Responsável</small>
          </li>
        )}
        {list.map((m) => (
          <li key={m.id} title={m.name}>
            <Avatar name={m.name} image={m.image} size={26} />
            <span>{m.name.split(" ")[0]}</span>
            {canEdit && (
              <button
                type="button"
                aria-label={`Remover ${m.name} do projeto`}
                onClick={() =>
                  startTransition(async () => {
                    change({ remove: m.id });
                    await removeProjectMember(projectId, m.id);
                  })
                }
              >
                ×
              </button>
            )}
          </li>
        ))}
        {!owner && list.length === 0 && <li className="none">Ninguém ainda</li>}
      </ul>
      {canEdit && available.length > 0 && (
        <Dropdown label="Adicionar pessoa ao projeto" align="start" buttonClass="adm-members-add" button={<>+ Adicionar</>}>
          <MenuLabel>Adicionar ao projeto</MenuLabel>
          {available.map((u) => (
            <MenuAction
              key={u.id}
              icon={<Avatar name={u.name} image={u.image} size={20} />}
              onSelect={() =>
                startTransition(async () => {
                  change({ add: u });
                  await addProjectMember(projectId, u.id);
                })
              }
            >
              {u.name}
            </MenuAction>
          ))}
        </Dropdown>
      )}
    </div>
  );
}

/* ---------- anotações ---------- */

type Note = {
  id: string;
  text: string;
  author: string | null;
  authorId: string | null;
  image: string | null;
  kind: string;
  pinned: boolean;
  edited: boolean;
  createdAt: string;
};

const when = (iso: string) => {
  const date = new Date(iso);
  const diff = (Date.now() - date.getTime()) / 1000;
  if (diff < 60) return "agora";
  if (diff < 3600) return `há ${Math.floor(diff / 60)} min`;
  if (diff < 86400 && new Date().getDate() === date.getDate()) return `hoje, ${date.toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" })}`;
  return date.toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" });
};

/**
 * Anotações da equipe (fixar, editar, excluir) separadas do histórico automático
 * (mudanças de etapa, tarefas, pessoas). Ctrl+Enter salva.
 */
export function Notes({ projectId, notes, me, canEdit, canModerate }: { projectId: string; notes: Note[]; me: string; canEdit: boolean; canModerate: boolean }) {
  const router = useRouter();
  const [tab, setTab] = useState<"notas" | "historico">("notas");
  const [text, setText] = useState("");
  const [editing, setEditing] = useState<{ id: string; text: string } | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [pending, startTransition] = useTransition();

  const written = notes.filter((n) => n.kind === "nota").sort((a, b) => Number(b.pinned) - Number(a.pinned));
  const history = notes.filter((n) => n.kind !== "nota");

  function run(action: () => Promise<{ error?: string } | void>, after?: () => void) {
    setError(null);
    startTransition(async () => {
      const result = await action();
      if (result?.error) setError(result.error);
      else after?.();
      router.refresh();
    });
  }

  function submit() {
    if (!text.trim() || pending) return;
    run(() => addNote(projectId, text), () => setText(""));
  }

  return (
    <div className="adm-notes">
      <div className="adm-notes-tabs" role="tablist" aria-label="Anotações e histórico">
        <button type="button" role="tab" aria-selected={tab === "notas"} className={tab === "notas" ? "on" : ""} onClick={() => setTab("notas")}>
          Anotações <span>{written.length}</span>
        </button>
        <button type="button" role="tab" aria-selected={tab === "historico"} className={tab === "historico" ? "on" : ""} onClick={() => setTab("historico")}>
          Histórico <span>{history.length}</span>
        </button>
      </div>

      {tab === "notas" ? (
        <>
          {canEdit && (
            <div className="adm-notes-composer">
              <textarea
                value={text}
                onChange={(e) => setText(e.target.value)}
                onKeyDown={(e) => {
                  if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) {
                    e.preventDefault();
                    submit();
                  }
                }}
                rows={text.split("\n").length > 2 ? 5 : 3}
                maxLength={4000}
                aria-label="Nova anotação"
                placeholder="Registre o que foi feito, decisões, combinados com o cliente…"
              />
              <div>
                <small>Ctrl + Enter para salvar</small>
                <button type="button" className="adm-btn small" disabled={pending || !text.trim()} onClick={submit}>
                  {pending ? "Salvando…" : "Salvar anotação"}
                </button>
              </div>
            </div>
          )}
          {error && (
            <p className="adm-msg error" role="alert">
              {error}
            </p>
          )}
          {written.length === 0 ? (
            <p className="adm-notes-empty">Nenhuma anotação ainda.</p>
          ) : (
            <ul className="adm-notes-list">
              {written.map((n) => {
                const mine = n.authorId === me || canModerate;
                const isEditing = editing?.id === n.id;
                return (
                  <li key={n.id} className={n.pinned ? "pinned" : ""}>
                    <Avatar name={n.author ?? "?"} image={n.image} size={32} />
                    <div className="adm-note-body">
                      <div className="adm-note-head">
                        <strong>{n.author ?? "Equipe"}</strong>
                        <time dateTime={n.createdAt} suppressHydrationWarning>{when(n.createdAt)}</time>
                        {n.edited && <small>(editada)</small>}
                        {n.pinned && <span className="adm-note-pin">Fixada</span>}
                        {canEdit && !isEditing && (
                          <span className="adm-note-actions">
                            <button type="button" onClick={() => run(() => pinNote(n.id, !n.pinned))}>
                              {n.pinned ? "Desafixar" : "Fixar"}
                            </button>
                            {mine && (
                              <>
                                <button type="button" onClick={() => setEditing({ id: n.id, text: n.text })}>
                                  Editar
                                </button>
                                <button
                                  type="button"
                                  className="danger"
                                  onClick={() => {
                                    if (window.confirm("Excluir esta anotação?")) run(() => deleteNote(n.id));
                                  }}
                                >
                                  Excluir
                                </button>
                              </>
                            )}
                          </span>
                        )}
                      </div>
                      {isEditing ? (
                        <div className="adm-notes-composer">
                          <textarea
                            autoFocus
                            value={editing.text}
                            rows={4}
                            maxLength={4000}
                            aria-label="Editar anotação"
                            onChange={(e) => setEditing({ id: n.id, text: e.target.value })}
                            onKeyDown={(e) => {
                              if (e.key === "Escape") {
                                e.stopPropagation();
                                setEditing(null);
                              }
                              if (e.key === "Enter" && (e.ctrlKey || e.metaKey)) run(() => updateNote(n.id, editing.text), () => setEditing(null));
                            }}
                          />
                          <div>
                            <button type="button" className="adm-btn ghost small" onClick={() => setEditing(null)}>
                              Cancelar
                            </button>
                            <button type="button" className="adm-btn small" disabled={pending} onClick={() => run(() => updateNote(n.id, editing.text), () => setEditing(null))}>
                              Salvar
                            </button>
                          </div>
                        </div>
                      ) : (
                        <p>{n.text}</p>
                      )}
                    </div>
                  </li>
                );
              })}
            </ul>
          )}
        </>
      ) : history.length === 0 ? (
        <p className="adm-notes-empty">Nada registrado ainda.</p>
      ) : (
        <ol className="adm-timeline">
          {history.map((n) => (
            <li key={n.id} className="system">
              <div className="adm-timeline-head">
                <strong>{n.author ?? "Sistema"}</strong>
                <time dateTime={n.createdAt} suppressHydrationWarning>{when(n.createdAt)}</time>
              </div>
              <p>{n.text}</p>
            </li>
          ))}
        </ol>
      )}
    </div>
  );
}
