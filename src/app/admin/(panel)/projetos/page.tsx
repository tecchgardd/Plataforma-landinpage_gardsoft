import Link from "next/link";
import { z } from "zod";
import PageHeader from "@/components/admin/PageHeader";
import ActionForm, { ConfirmButton } from "@/components/admin/ActionForm";
import Avatar from "@/components/admin/Avatar";
import { DocumentBadge, StatusBadge } from "@/components/admin/Badges";
import StageBadge from "@/components/admin/StageBadge";
import Files from "@/components/admin/Files";
import { fromDbDate, prisma } from "@/lib/prisma";
import { getTeam } from "@/lib/activity";
import { getAccess, requireAccess } from "@/lib/access";
import { shortDate } from "@/lib/admin/format";
import QuoteList, { quoteListSelect } from "@/components/admin/QuoteList";
import { getColumns } from "@/lib/project-columns";
import { typeOf } from "@/lib/documents";
import { deleteProject, deleteProjectFile, saveProject, uploadProjectFile } from "../../_actions/projects";
import Board, { type Card } from "./Board";
import ModalShell from "./ModalShell";
import ProjectFields from "./ProjectFields";
import { Updates } from "./ProjectParts";
import TaskBoard from "./TaskBoard";
import Can from "@/components/admin/Can";

export const metadata = { title: "Projetos" };

const linkLabels = [
  { key: "githubUrl", label: "GitHub" },
  { key: "previewUrl", label: "Preview" },
  { key: "designUrl", label: "Design" },
  { key: "docsUrl", label: "Documentação" },
  { key: "url", label: "Site no ar" },
] as const;

export default async function ProjectsPage({ searchParams }: { searchParams: Promise<{ projeto?: string }> }) {
  await requireAccess("projetos", 1);
  const { projeto } = await searchParams;
  const openId = projeto && z.uuid().safeParse(projeto).success ? projeto : null;
  const today = new Date().toISOString().slice(0, 10);
  const access = await getAccess();
  const level = access?.level("projetos") ?? 0;

  const [columns, projects, open, clients, team] = await Promise.all([
    getColumns(),
    prisma.project.findMany({
      include: {
        client: { select: { name: true, company: true } },
        owner: { select: { name: true, image: true } },
        tasks: { select: { done: true } },
        _count: { select: { files: true } },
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
            owner: { select: { name: true, image: true } },
            tasks: {
              include: { assignee: { select: { id: true, name: true, image: true } } },
              orderBy: [{ position: "asc" }, { createdAt: "asc" }],
            },
            updates: { orderBy: { createdAt: "desc" }, take: 100 },
            files: { select: { id: true, name: true, label: true, size: true, mime: true, createdAt: true }, orderBy: { createdAt: "desc" } },
            projectDocuments: { select: { id: true, number: true, title: true, type: true, status: true, version: true }, orderBy: { updatedAt: "desc" } },
            quotes: { select: quoteListSelect, orderBy: { createdAt: "desc" } },
          },
        })
      : null,
    openId ? prisma.client.findMany({ select: { id: true, name: true, company: true }, orderBy: { name: "asc" } }) : [],
    openId ? getTeam() : [],
  ]);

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

  return (
    <>
      <PageHeader
        title="Projetos"
        subtitle={`Arraste os cards entre as colunas e organize o quadro do jeito da equipe. Clique para abrir o projeto. ${inProgress} em andamento.`}
        actions={
          <Link href="/admin/projetos/novo" className="adm-btn">
            + Novo projeto
          </Link>
        }
      />
      <Board
        columns={columns.map(({ id, name, wipLimit, done }) => ({ id, name, wipLimit, done }))}
        cards={cards}
        can={{ move: level >= 2, manage: level >= 2, remove: level >= 3 }}
      />

      {open && (
        <ModalShell title={open.name}>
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
              {open.owner && (
                <span className="adm-owner">
                  <Avatar name={open.owner.name} image={open.owner.image} size={22} /> {open.owner.name}
                </span>
              )}
              {open.dueDate && <span>📅 Entrega {shortDate(fromDbDate(open.dueDate))}</span>}
            </div>
            <nav className="adm-modal-links" aria-label="Links do projeto">
              <Link href={`/admin/contratos/novo?projeto=${open.id}`} className="adm-btn small">
                Gerar contrato
              </Link>
              {linkLabels.map(({ key, label }) =>
                open[key] ? (
                  <a key={key} href={open[key]!} target="_blank" rel="noopener noreferrer" className="adm-btn ghost small">
                    {label} ↗
                  </a>
                ) : null,
              )}
            </nav>
          </header>

          <div className="adm-modal-body">
            <section className="adm-modal-tasks">
              <h3>Tarefas</h3>
              <TaskBoard
                projectId={open.id}
                tasks={open.tasks.map((t) => ({
                  id: t.id,
                  title: t.title,
                  description: t.description,
                  status: t.status,
                  priority: t.priority,
                  assignee: t.assignee,
                  dueDate: fromDbDate(t.dueDate),
                }))}
                team={team}
                me={access?.user.id ?? ""}
                today={today}
                canEdit={level >= 2}
              />
            </section>
            <div className="adm-modal-main">
              {open.description && (
                <section>
                  <h3>Escopo</h3>
                  <p className="adm-prewrap">{open.description}</p>
                </section>
              )}
              <section>
                <h3>Atualizações</h3>
                <Updates
                  projectId={open.id}
                  notes={open.updates.map((n) => ({ id: n.id, text: n.text, author: n.author, kind: n.kind, createdAt: n.createdAt.toISOString() }))}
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
                <Files
                  type="projeto"
                  files={open.files.map((f) => ({ ...f, createdAt: f.createdAt.toISOString() }))}
                  upload={uploadProjectFile.bind(null, open.id)}
                  remove={deleteProjectFile}
                  suggestions={["Briefing", "Contrato", "Layout aprovado", "Logo e identidade", "Textos do cliente", "Acessos"]}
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
                    <h3>Documentos oficiais</h3>
                    <Can module="documentos" level={2}>
                      <Link href={`/admin/documentos/novo?projeto=${open.id}`}>+ Novo</Link>
                    </Can>
                  </div>
                  {open.projectDocuments.length === 0 ? (
                    <p className="adm-card-sub">Termo de abertura, escopo, MER, aprovação de layout… nenhum ainda.</p>
                  ) : (
                    <ul className="adm-list compact">
                      {open.projectDocuments.map((d) => (
                        <li key={d.id}>
                          <Link href={`/admin/documentos/${d.id}`}>
                            <span>
                              <strong>{typeOf(d.type).short}</strong>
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
