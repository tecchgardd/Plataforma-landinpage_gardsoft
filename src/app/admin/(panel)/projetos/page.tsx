import Link from "next/link";
import { z } from "zod";
import ActionForm, { ConfirmButton } from "@/components/admin/ActionForm";
import Avatar from "@/components/admin/Avatar";
import { DocumentBadge, StatusBadge } from "@/components/admin/Badges";
import StageBadge from "@/components/admin/StageBadge";
import { fromDbDate, prisma } from "@/lib/prisma";
import { getTeam } from "@/lib/activity";
import { getAccess, requireAccess } from "@/lib/access";
import { shortDate } from "@/lib/admin/format";
import QuoteList, { quoteListSelect } from "@/components/admin/QuoteList";
import { getColumns } from "@/lib/project-columns";
import { typeOf } from "@/lib/documents";
import { archiveProject, archiveProjectAndClose, deleteProject, saveProject } from "../../_actions/projects";
import Board, { type Card } from "./Board";
import ModalShell from "./ModalShell";
import ProjectFields from "./ProjectFields";
import { Members, Notes } from "./ProjectParts";
import ProjectFiles from "./ProjectFiles";
import TaskBoard from "./TaskBoard";
import ProjectPicker, { type PickerProject } from "./ProjectPicker";
import { Empty } from "@/components/admin/PageHeader";
import { DONE_STATUS } from "@/lib/project-tasks";
import Can from "@/components/admin/Can";

export const metadata = { title: "Projetos" };

const linkLabels = [
  { key: "githubUrl", label: "GitHub" },
  { key: "previewUrl", label: "Preview" },
  { key: "designUrl", label: "Design" },
  { key: "docsUrl", label: "Documentação" },
  { key: "url", label: "Site no ar" },
] as const;

const isUuid = (v?: string): v is string => Boolean(v && z.uuid().safeParse(v).success);
const taskInclude = { assignee: { select: { id: true, name: true, image: true } } } as const;

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ projeto?: string; p?: string; view?: string }> }) {
  await requireAccess("projetos", 1);
  const { projeto, p, view: viewParam } = await searchParams;
  const view = viewParam === "etapas" ? "etapas" : "tarefas";
  const openId = isUuid(projeto) ? projeto : null;
  const today = new Date().toISOString().slice(0, 10);
  const access = await getAccess();
  const level = access?.level("projetos") ?? 0;

  const [columns, allProjects, open, clients, team] = await Promise.all([
    getColumns(),
    prisma.project.findMany({
      include: {
        client: { select: { name: true, company: true } },
        owner: { select: { name: true, image: true } },
        tasks: { select: { done: true, dueDate: true } },
        _count: { select: { files: { where: { complete: true } } } },
        quotes: { select: { number: true }, orderBy: { createdAt: "desc" }, take: 1 },
      },
      orderBy: [{ position: "asc" }, { createdAt: "asc" }],
    }),
    openId
      ? prisma.project.findUnique({
          where: { id: openId },
          include: {
            client: { select: { id: true, name: true, company: true, phone: true } },
            lead: { select: { id: true, name: true, status: true } },
            owner: { select: { id: true, name: true, image: true } },
            members: { select: { user: { select: { id: true, name: true, image: true } } }, orderBy: { createdAt: "asc" } },
            tasks: { include: taskInclude, orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
            updates: { include: { authorUser: { select: { image: true } } }, orderBy: { createdAt: "desc" }, take: 200 },
            files: { where: { complete: true }, select: { id: true, name: true, size: true, mime: true, createdAt: true }, orderBy: { createdAt: "desc" } },
            // Dentro do projeto só se gera o termo de abertura (os demais tipos seguem no módulo Documentos).
            projectDocuments: { where: { type: "tap" }, select: { id: true, number: true, title: true, type: true, status: true, version: true }, orderBy: { updatedAt: "desc" } },
            quotes: { select: quoteListSelect, orderBy: { createdAt: "desc" } },
          },
        })
      : null,
    openId ? prisma.client.findMany({ select: { id: true, name: true, company: true }, orderBy: { name: "asc" } }) : [],
    getTeam(),
  ]);

  // Arquivados saem do quadro e da lista principal; ficam só na seção "Arquivados" da barra.
  const projects = allProjects.filter((pr) => !pr.archivedAt);
  const archivedProjects = allProjects.filter((pr) => pr.archivedAt);
  // Projetos em colunas de entrega não atrasam nem contam como "em andamento".
  const doneIds = new Set(columns.filter((c) => c.done).map((c) => c.id));
  const cards: Card[] = projects.map((p) => {
    const due = fromDbDate(p.dueDate);
    return {
      id: p.id,
      name: p.name,
      stage: p.stage,
      client: p.client ? (p.client.company ?? p.client.name) : null,
      owner: p.owner,
      quote: p.quotes[0]?.number ?? null,
      due: due ? shortDate(due) : null,
      late: Boolean(due && due < today && !doneIds.has(p.stage)),
      tasksDone: p.tasks.filter((t) => t.done).length,
      tasksTotal: p.tasks.length,
      files: p._count.files,
      github: p.githubUrl,
      preview: p.previewUrl,
    };
  });
  const inProgress = projects.filter((p) => !doneIds.has(p.stage)).length;

  // Visão "Tarefas": projeto escolhido na barra lateral (ou o aberto por link), senão o primeiro em andamento.
  const known = new Set(allProjects.map((pr) => pr.id));
  const selectedId =
    view === "tarefas"
      ? ([p, openId].find((id) => isUuid(id ?? undefined) && known.has(id!)) ??
        projects.find((pr) => !doneIds.has(pr.stage))?.id ??
        projects[0]?.id ??
        null)
      : null;
  const selected = selectedId
    ? selectedId === open?.id
      ? open
      : await prisma.project.findUnique({
          where: { id: selectedId },
          include: {
            client: { select: { id: true, name: true, company: true } },
            owner: { select: { name: true, image: true } },
            tasks: { include: taskInclude, orderBy: [{ position: "asc" }, { createdAt: "asc" }] },
          },
        })
    : null;
  const toPicker = (pr: (typeof allProjects)[number]): PickerProject => {
    const due = fromDbDate(pr.dueDate);
    const pending = pr.tasks.filter((t) => !t.done);
    return {
      id: pr.id,
      name: pr.name,
      client: pr.client ? (pr.client.company ?? pr.client.name) : null,
      stage: pr.stage,
      open: pending.length,
      total: pr.tasks.length,
      late:
        !doneIds.has(pr.stage) &&
        (Boolean(due && due < today) || pending.some((t) => { const d = fromDbDate(t.dueDate); return Boolean(d && d < today); })),
    };
  };
  const picker = projects.map(toPicker);
  const archivedPicker = archivedProjects.map(toPicker);
  const toItems = (tasks: NonNullable<typeof selected>["tasks"]) =>
    tasks.map((t) => ({
      id: t.id,
      title: t.title,
      description: t.description,
      status: t.status,
      priority: t.priority,
      assignee: t.assignee,
      dueDate: fromDbDate(t.dueDate),
    }));
  const closeHref = view === "etapas" ? "/admin/projetos?view=etapas" : `/admin/projetos?p=${selectedId ?? ""}`;
  const selectedDue = selected ? fromDbDate(selected.dueDate) : null;
  const selectedOpen = selected ? selected.tasks.filter((t) => t.status !== DONE_STATUS).length : 0;

  return (
    <>
      <header className="adm-page-head">
        <div>
          <h1>Projetos</h1>
          <p>
            {view === "tarefas"
              ? "Escolha um projeto na barra ao lado e organize as tarefas dele por status."
              : "Arraste os cards entre as colunas e organize o quadro do jeito da equipe. Clique para abrir o projeto."}{" "}
            {inProgress} em andamento.
          </p>
        </div>
        <div className="adm-page-actions">
          <nav className="adm-tabs" aria-label="Visão">
            <Link href={`/admin/projetos${selectedId ? `?p=${selectedId}` : ""}`} className={view === "tarefas" ? "active" : ""} aria-current={view === "tarefas" ? "page" : undefined}>
              Tarefas
            </Link>
            <Link href="/admin/projetos?view=etapas" className={view === "etapas" ? "active" : ""} aria-current={view === "etapas" ? "page" : undefined}>
              Etapas
            </Link>
          </nav>
          <Link href="/admin/projetos/novo" className="adm-btn">
            + Novo projeto
          </Link>
        </div>
      </header>

      {view === "etapas" ? (
        <Board
          columns={columns.map(({ id, name, wipLimit, done }) => ({ id, name, wipLimit, done }))}
          cards={cards}
          can={{ move: level >= 2, manage: level >= 2, remove: level >= 3 }}
        />
      ) : projects.length === 0 ? (
        <Empty title="Nenhum projeto ainda">Crie o primeiro projeto para começar a organizar as tarefas.</Empty>
      ) : (
        <div className="adm-pj">
          <ProjectPicker
            projects={picker}
            archived={archivedPicker}
            groups={columns.map(({ id, name, done }) => ({ id, name, done }))}
            selected={selectedId}
            can={{ archive: level >= 2, remove: level >= 3 }}
          />
          <section className="adm-pj-main" aria-label={selected?.name ?? "Projeto"}>
            {selected && (
              <>
                <header className="adm-pj-head">
                  <div>
                    <span className="adm-pj-badges">
                      <StageBadge value={selected.stage} />
                      {selected.archivedAt && <span className="adm-badge">Arquivado em {shortDate(selected.archivedAt)}</span>}
                    </span>
                    <h2>{selected.name}</h2>
                    <div className="adm-modal-meta">
                      {selected.client && <span>🏢 {selected.client.company ?? selected.client.name}</span>}
                      {selected.owner && (
                        <span className="adm-owner">
                          <Avatar name={selected.owner.name} image={selected.owner.image} size={22} /> {selected.owner.name}
                        </span>
                      )}
                      {selectedDue && <span className={selectedDue < today && !doneIds.has(selected.stage) ? "adm-pj-late" : ""}>📅 Entrega {shortDate(selectedDue)}</span>}
                      <span>
                        {selected.tasks.length === 0 ? "Nenhuma tarefa" : `${selectedOpen} aberta${selectedOpen === 1 ? "" : "s"} de ${selected.tasks.length}`}
                      </span>
                    </div>
                  </div>
                  <div className="adm-pj-head-actions">
                    {selected.archivedAt && level >= 2 && (
                      <form action={archiveProject.bind(null, selected.id, false)}>
                        <button type="submit" className="adm-btn small">
                          Desarquivar
                        </button>
                      </form>
                    )}
                    <Link href={`/admin/projetos?p=${selected.id}&projeto=${selected.id}`} scroll={false} className="adm-btn ghost small">
                      Detalhes do projeto
                    </Link>
                  </div>
                </header>
                <TaskBoard
                  key={selected.id}
                  projectId={selected.id}
                  tasks={toItems(selected.tasks)}
                  team={team}
                  me={access?.user.id ?? ""}
                  today={today}
                  canEdit={level >= 2}
                />
              </>
            )}
          </section>
        </div>
      )}

      {open && (
        <ModalShell title={open.name} closeHref={closeHref}>
          <header className="adm-modal-head">
            <StageBadge value={open.stage} />
            <h2>{open.name}</h2>
            <div className="adm-modal-meta">
              {open.client && (
                <Link href={`/admin/clientes/${open.client.id}`}>🏢 {open.client.company ?? open.client.name}</Link>
              )}
              {open.lead && (
                <Link href={`/admin/leads/${open.lead.id}`}>
                  👤 Lead: {open.lead.name} <StatusBadge value={open.lead.status} />
                </Link>
              )}
              {open.dueDate && <span>📅 Entrega {shortDate(fromDbDate(open.dueDate))}</span>}
            </div>
            <Members
              projectId={open.id}
              owner={open.owner}
              members={open.members.map((m) => m.user)}
              team={team}
              canEdit={level >= 2}
            />
            {linkLabels.some(({ key }) => open[key]) && (
              <nav className="adm-modal-links" aria-label="Links do projeto">
                {linkLabels.map(({ key, label }) =>
                  open[key] ? (
                    <a key={key} href={open[key]!} target="_blank" rel="noopener noreferrer" className="adm-btn ghost small">
                      {label} ↗
                    </a>
                  ) : null,
                )}
              </nav>
            )}
          </header>

          <div className="adm-modal-body">
            {/* Na visão de tarefas o quadro já está atrás do modal: aqui ele só aparece na visão de etapas. */}
            {view === "etapas" && (
              <section className="adm-modal-tasks">
                <h3>Tarefas</h3>
                <TaskBoard
                  projectId={open.id}
                  tasks={toItems(open.tasks)}
                  team={team}
                  me={access?.user.id ?? ""}
                  today={today}
                  canEdit={level >= 2}
                />
              </section>
            )}
            <div className="adm-modal-main">
              {open.description && (
                <section>
                  <h3>Escopo</h3>
                  <p className="adm-prewrap">{open.description}</p>
                </section>
              )}
              <section>
                <h3>Anotações</h3>
                <Notes
                  projectId={open.id}
                  me={access?.user.id ?? ""}
                  canEdit={level >= 2}
                  canModerate={level >= 3}
                  notes={open.updates.map((n) => ({
                    id: n.id,
                    text: n.text,
                    author: n.author,
                    authorId: n.authorId,
                    image: n.authorUser?.image ?? null,
                    kind: n.kind,
                    pinned: n.pinned,
                    edited: Boolean(n.editedAt),
                    createdAt: n.createdAt.toISOString(),
                  }))}
                />
              </section>
              <details className="adm-modal-edit">
                <summary>Editar detalhes, escopo e links</summary>
                <ActionForm action={saveProject.bind(null, open.id)} submitLabel="Salvar projeto">
                  <ProjectFields project={open} clients={clients} team={team} />
                </ActionForm>
              </details>
            </div>
            <aside className="adm-modal-side">
              <section>
                <h3>Documentação</h3>
                <ProjectFiles
                  projectId={open.id}
                  files={open.files.map((f) => ({ ...f, createdAt: f.createdAt.toISOString() }))}
                  canEdit={level >= 2}
                />
              </section>
              <Can module="orcamentos" level={1}>
                <section>
                  <div className="adm-card-head">
                    <h3>Orçamento</h3>
                    <Can module="orcamentos" level={2}>
                      <Link href={`/admin/orcamentos/novo?projeto=${open.id}`}>+ Novo</Link>
                    </Can>
                  </div>
                  <QuoteList quotes={open.quotes} empty="Os valores do projeto ficam no orçamento. Nenhum vinculado ainda." />
                </section>
              </Can>
              <Can module="documentos" level={1}>
                <section>
                  <div className="adm-card-head">
                    <h3>Termo de abertura</h3>
                    <Can module="documentos" level={2}>
                      <Link href={`/admin/documentos/novo?projeto=${open.id}&tipo=tap`}>+ Gerar</Link>
                    </Can>
                  </div>
                  {open.projectDocuments.length === 0 ? (
                    <p className="adm-card-sub">Nenhum termo de abertura gerado ainda.</p>
                  ) : (
                    <ul className="adm-list compact">
                      {open.projectDocuments.map((d) => (
                        <li key={d.id}>
                          <Link href={`/admin/documentos/${d.id}`}>
                            <span>
                              <strong>{d.title || typeOf(d.type).short}</strong>
                              <small>
                                {d.number} · v{d.version}
                              </small>
                            </span>
                            <DocumentBadge status={d.status} />
                          </Link>
                        </li>
                      ))}
                    </ul>
                  )}
                </section>
              </Can>
              <Can module="projetos" level={2}>
                <form action={open.archivedAt ? archiveProject.bind(null, open.id, false) : archiveProjectAndClose.bind(null, open.id)}>
                  <button type="submit" className="adm-btn ghost">
                    {open.archivedAt ? "Desarquivar projeto" : "Arquivar projeto"}
                  </button>
                </form>
              </Can>
              <Can module="projetos" level={3}>
                <ConfirmButton
                  action={deleteProject.bind(null, open.id)}
                  confirm="Excluir este projeto, as tarefas, as atualizações e os anexos?"
                  className="adm-btn danger ghost"
                >
                  Excluir projeto
                </ConfirmButton>
              </Can>
            </aside>
          </div>
        </ModalShell>
      )}
    </>
  );
}
