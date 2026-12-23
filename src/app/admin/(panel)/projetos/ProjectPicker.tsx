"use client";

import Link from "next/link";
import { useRouter } from "next/navigation";
import { useEffect, useRef, useState } from "react";
import Dropdown, { MenuAction, MenuLabel, MenuSeparator, menuIcons } from "@/components/admin/Dropdown";
import { archiveProject, removeProject } from "../../_actions/projects";

export type PickerProject = {
  id: string;
  name: string;
  client: string | null;
  stage: string;
  /** Tarefas ainda não concluídas */
  open: number;
  total: number;
  late: boolean;
};

type Group = { id: string; name: string; done: boolean };
/** Nível 2 arquiva/desarquiva, nível 3 exclui. */
type Can = { archive: boolean; remove: boolean };

const archiveIcon = (
  <svg width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
    <path d="M3 4h18v4H3zM5 8v11a1 1 0 0 0 1 1h12a1 1 0 0 0 1-1V8M10 12h4" />
  </svg>
);

/** Barra lateral: busca e lista dos projetos agrupados pela coluna do quadro, com arquivar e excluir. */
export default function ProjectPicker({
  projects,
  archived,
  groups,
  selected,
  can,
}: {
  projects: PickerProject[];
  archived: PickerProject[];
  groups: Group[];
  selected: string | null;
  can: Can;
}) {
  const router = useRouter();
  const [query, setQuery] = useState("");
  const [showDone, setShowDone] = useState(false);
  const [showArchived, setShowArchived] = useState(() => archived.some((p) => p.id === selected));
  const activeRef = useRef<HTMLAnchorElement>(null);

  useEffect(() => {
    activeRef.current?.scrollIntoView({ block: "nearest" });
  }, [selected]);

  const q = query.trim().toLocaleLowerCase("pt-BR");
  const match = (p: PickerProject) => !q || `${p.name} ${p.client ?? ""}`.toLocaleLowerCase("pt-BR").includes(q);
  const doneCount = projects.filter((p) => groups.find((g) => g.id === p.stage)?.done).length;
  const archivedShown = archived.filter(match);

  async function archive(p: PickerProject, value: boolean) {
    await archiveProject(p.id, value);
    // Arquivou o projeto aberto: ele sai da tela e abre o primeiro da lista.
    if (value && p.id === selected) router.replace("/admin/projetos", { scroll: false });
    router.refresh();
  }

  async function remove(p: PickerProject) {
    await removeProject(p.id);
    // Excluiu o projeto aberto: volta para o primeiro da lista.
    if (p.id === selected) router.replace("/admin/projetos", { scroll: false });
    router.refresh();
  }

  const item = (p: PickerProject, isArchived: boolean) => {
    const active = p.id === selected;
    const pct = p.total ? Math.round(((p.total - p.open) / p.total) * 100) : 0;
    return (
      <li key={p.id} className={isArchived ? "archived" : ""}>
        <Link
          ref={active ? activeRef : undefined}
          href={`/admin/projetos?p=${p.id}`}
          scroll={false}
          className={active ? "active" : ""}
          aria-current={active ? "page" : undefined}
        >
          <strong>{p.name}</strong>
          {p.client && <small>{p.client}</small>}
          <span className="adm-pj-item-foot">
            <span className="adm-pj-bar" aria-hidden="true">
              <span style={{ width: `${pct}%` }} />
            </span>
            <span className={p.late && !isArchived ? "late" : ""}>
              {p.total === 0 ? "Sem tarefas" : p.open === 0 ? "Tudo feito ✓" : `${p.open} aberta${p.open > 1 ? "s" : ""}`}
            </span>
          </span>
        </Link>
        {(can.archive || can.remove) && (
          <Dropdown
            label={`Ações do projeto ${p.name}`}
            buttonClass="adm-icon-btn adm-pj-menu"
            button={
              <svg width="16" height="16" viewBox="0 0 24 24" fill="currentColor" aria-hidden="true">
                <circle cx="5" cy="12" r="1.8" />
                <circle cx="12" cy="12" r="1.8" />
                <circle cx="19" cy="12" r="1.8" />
              </svg>
            }
          >
            <MenuLabel>{p.name}</MenuLabel>
            {can.archive &&
              (isArchived ? (
                <MenuAction icon={menuIcons.recover} onSelect={() => archive(p, false)}>
                  Desarquivar
                </MenuAction>
              ) : (
                <MenuAction icon={archiveIcon} onSelect={() => archive(p, true)}>
                  Arquivar
                </MenuAction>
              ))}
            {can.remove && (
              <>
                <MenuSeparator />
                <MenuAction
                  icon={menuIcons.trash}
                  danger
                  confirm={`Excluir o projeto "${p.name}" com as tarefas, atualizações e anexos? Isso não pode ser desfeito. Para só tirar da lista, use Arquivar.`}
                  onSelect={() => remove(p)}
                >
                  Excluir projeto
                </MenuAction>
              </>
            )}
          </Dropdown>
        )}
      </li>
    );
  };

  return (
    <aside className="adm-pj-side" aria-label="Projetos">
      <div className="adm-pj-search">
        <input type="search" value={query} onChange={(e) => setQuery(e.target.value)} placeholder="Buscar projeto ou cliente" aria-label="Buscar projeto" />
      </div>
      <nav className="adm-pj-list">
        {groups.map((g) => {
          // Projetos entregues ficam escondidos, exceto na busca ou quando um deles está aberto.
          const items = projects.filter((p) => p.stage === g.id && match(p) && (!g.done || showDone || q || p.id === selected));
          if (items.length === 0) return null;
          return (
            <section key={g.id}>
              <h4>
                {g.name}
                <span>{items.length}</span>
              </h4>
              <ul>{items.map((p) => item(p, false))}</ul>
            </section>
          );
        })}
        {(showArchived || (q && archivedShown.length > 0)) && archivedShown.length > 0 && (
          <section className="adm-pj-archived">
            <h4>
              Arquivados
              <span>{archivedShown.length}</span>
            </h4>
            <ul>{archivedShown.map((p) => item(p, true))}</ul>
          </section>
        )}
        {q && !projects.some(match) && archivedShown.length === 0 && <p className="adm-pj-none">Nenhum projeto encontrado.</p>}
      </nav>
      {!q && (doneCount > 0 || archived.length > 0) && (
        <div className="adm-pj-toggles">
          {doneCount > 0 && (
            <button type="button" onClick={() => setShowDone((v) => !v)}>
              {showDone ? "Esconder entregues" : `Mostrar entregues (${doneCount})`}
            </button>
          )}
          {archived.length > 0 && (
            <button type="button" onClick={() => setShowArchived((v) => !v)}>
              {showArchived ? "Esconder arquivados" : `Arquivados (${archived.length})`}
            </button>
          )}
        </div>
      )}
    </aside>
  );
}
