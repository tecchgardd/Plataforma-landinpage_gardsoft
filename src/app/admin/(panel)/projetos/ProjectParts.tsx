"use client";

import { useActionState, useEffect, useRef, useTransition } from "react";
import type { FormState } from "@/lib/admin/form";
import { addNote, deleteNote } from "../../_actions/projects";

type Note = { id: string; text: string; author: string | null; kind: string; createdAt: string };

/** Atualizações do projeto (registro das ações) + histórico automático. */
export function Updates({ projectId, notes }: { projectId: string; notes: Note[] }) {
  const [state, action, pending] = useActionState(addNote.bind(null, projectId) as (s: FormState, f: FormData) => Promise<FormState>, {});
  const [, startTransition] = useTransition();
  const formRef = useRef<HTMLFormElement>(null);
  useEffect(() => {
    if (state.success) formRef.current?.reset();
  }, [state]);

  return (
    <div className="adm-updates">
      <form ref={formRef} action={action} className="adm-note-form">
        <textarea name="text" rows={3} placeholder="O que foi feito? Ex.: Cliente aprovou o layout da home, ajustar cores do rodapé." maxLength={4000} />
        <div>
          <button type="submit" className="adm-btn small" disabled={pending}>
            {pending ? "Salvando..." : "Registrar atualização"}
          </button>
          {state.error && <span className="adm-msg error">{state.error}</span>}
        </div>
      </form>
      <ol className="adm-timeline">
        {notes.map((n) => (
          <li key={n.id} className={n.kind === "sistema" ? "system" : ""}>
            <div className="adm-timeline-head">
              <strong>{n.author ?? "Sistema"}</strong>
              <time>{new Date(n.createdAt).toLocaleString("pt-BR", { day: "2-digit", month: "short", hour: "2-digit", minute: "2-digit" })}</time>
              {n.kind === "nota" && (
                <button
                  type="button"
                  aria-label="Excluir atualização"
                  onClick={() => {
                    if (window.confirm("Excluir esta atualização?")) startTransition(() => deleteNote(n.id));
                  }}
                >
                  ×
                </button>
              )}
            </div>
            <p>{n.text}</p>
          </li>
        ))}
      </ol>
    </div>
  );
}
