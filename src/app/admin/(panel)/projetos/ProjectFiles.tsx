"use client";

import { useRouter } from "next/navigation";
import { useRef, useState, useTransition, type DragEvent } from "react";
import {
  appendProjectUpload,
  cancelProjectUpload,
  deleteProjectFile,
  finishProjectUploads,
  startProjectUpload,
} from "../../_actions/projects";

type FileRow = { id: string; name: string; size: number; mime: string; createdAt: string };
type Item = { key: string; name: string; size: number; progress: number; error?: string; done?: boolean };

const MB = 1024 * 1024;
const MAX_FILE = 10 * MB;
const MAX_BATCH = 100 * MB;
/** Igual a UPLOAD_CHUNK_BYTES no servidor (abaixo do limite de 4,5 MB por requisição da Vercel). */
const CHUNK = 3 * MB;
const ACCEPT = ".pdf,.jpg,.jpeg,.png,.webp,.gif,.xml,.csv,.txt,.md,.docx,.xlsx,.pptx,.odt,.ods,.zip";

function sizeLabel(bytes: number) {
  if (bytes < MB) return `${Math.max(1, Math.round(bytes / 1024))} KB`;
  return `${(bytes / MB).toFixed(1).replace(".", ",")} MB`;
}

function kind(mime: string) {
  if (mime === "application/pdf") return "PDF";
  if (mime.startsWith("image/")) return "IMG";
  if (mime.includes("xml")) return "XML";
  if (mime.includes("sheet") || mime === "text/csv") return "PLAN";
  if (mime.includes("zip")) return "ZIP";
  if (mime.includes("word") || mime.includes("text")) return "DOC";
  return "ARQ";
}

/** Sobe um arquivo em partes; devolve o erro, se houver. */
async function sendFile(projectId: string, file: File, onProgress: (sent: number) => void) {
  let fileId: string | undefined;
  for (let start = 0; start < file.size; start += CHUNK) {
    const form = new FormData();
    form.append("chunk", file.slice(start, start + CHUNK));
    const result = fileId ? await appendProjectUpload(fileId, form) : await startProjectUpload(projectId, file.name, file.size, form);
    if (result.error) {
      if (fileId) await cancelProjectUpload(fileId);
      return result.error;
    }
    fileId = result.fileId;
    onProgress(Math.min(file.size, start + CHUNK));
  }
  return null;
}

/** Documentação do projeto: arraste ou escolha vários arquivos (até 10 MB cada, 100 MB por envio). */
export default function ProjectFiles({ projectId, files, canEdit }: { projectId: string; files: FileRow[]; canEdit: boolean }) {
  const router = useRouter();
  const inputRef = useRef<HTMLInputElement>(null);
  const [queue, setQueue] = useState<Item[]>([]);
  const [busy, setBusy] = useState(false);
  const [over, setOver] = useState(false);
  const [error, setError] = useState<string | null>(null);
  const [removing, startRemove] = useTransition();

  async function upload(list: File[]) {
    if (busy || list.length === 0) return;
    setError(null);
    const total = list.reduce((s, f) => s + f.size, 0);
    if (total > MAX_BATCH) {
      setError(`O envio tem ${sizeLabel(total)}: o limite é 100 MB por vez. Envie em partes.`);
      return;
    }
    const items: Item[] = list.map((f, i) => ({
      key: `${Date.now()}-${i}`,
      name: f.name,
      size: f.size,
      progress: 0,
      error: f.size > MAX_FILE ? "Maior que 10 MB" : f.size === 0 ? "Arquivo vazio" : undefined,
    }));
    setQueue(items);
    setBusy(true);
    const patch = (key: string, change: Partial<Item>) => setQueue((q) => q.map((it) => (it.key === key ? { ...it, ...change } : it)));

    // Um arquivo por vez: mantém cada requisição pequena e o progresso legível.
    for (const [i, file] of list.entries()) {
      const item = items[i];
      if (item.error) continue;
      try {
        const failed = await sendFile(projectId, file, (sent) => patch(item.key, { progress: sent / file.size }));
        patch(item.key, failed ? { error: failed } : { done: true, progress: 1 });
      } catch {
        patch(item.key, { error: "Falha de conexão" });
      }
    }
    await finishProjectUploads();
    setBusy(false);
    router.refresh();
    // Some com os enviados; os que falharam ficam na lista para a pessoa ver.
    setQueue((q) => q.filter((it) => it.error));
  }

  function onDrop(e: DragEvent<HTMLElement>) {
    e.preventDefault();
    setOver(false);
    if (canEdit) upload([...e.dataTransfer.files]);
  }

  return (
    <div className="adm-pfiles">
      {canEdit && (
        <label
          className={`adm-pfiles-drop ${over ? "over" : ""} ${busy ? "busy" : ""}`}
          onDragOver={(e) => {
            e.preventDefault();
            setOver(true);
          }}
          onDragLeave={() => setOver(false)}
          onDrop={onDrop}
        >
          <input
            ref={inputRef}
            type="file"
            multiple
            accept={ACCEPT}
            disabled={busy}
            onChange={(e) => {
              upload([...(e.target.files ?? [])]);
              e.target.value = "";
            }}
          />
          <svg width="22" height="22" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="1.8" strokeLinecap="round" strokeLinejoin="round" aria-hidden="true">
            <path d="M12 16V4M7 9l5-5 5 5M5 20h14" />
          </svg>
          <strong>{busy ? "Enviando…" : "Arraste arquivos ou clique para escolher"}</strong>
          <small>Vários de uma vez · até 10 MB cada · 100 MB por envio</small>
        </label>
      )}

      {error && (
        <p className="adm-msg error" role="alert">
          {error}
        </p>
      )}

      {queue.length > 0 && (
        <ul className="adm-pfiles-queue" aria-live="polite">
          {queue.map((it) => (
            <li key={it.key} className={it.error ? "error" : it.done ? "done" : ""}>
              <span className="name">{it.name}</span>
              <span className="state">{it.error ?? (it.done ? "Enviado" : `${Math.round(it.progress * 100)}%`)}</span>
              {!it.error && (
                <span className="bar" aria-hidden="true">
                  <span style={{ width: `${it.progress * 100}%` }} />
                </span>
              )}
            </li>
          ))}
          {!busy && (
            <li className="clear">
              <button type="button" onClick={() => setQueue([])}>
                Limpar avisos
              </button>
            </li>
          )}
        </ul>
      )}

      {files.length === 0 ? (
        <p className="adm-files-empty">Nenhum arquivo anexado.</p>
      ) : (
        <ul className="adm-pfiles-list">
          {files.map((f) => (
            <li key={f.id}>
              <span className="adm-file-kind">{kind(f.mime)}</span>
              <a href={`/api/arquivos/projeto/${f.id}`} target="_blank" rel="noopener noreferrer" className="adm-file-name">
                <strong title={f.name}>{f.name}</strong>
                <small>
                  {sizeLabel(f.size)} · {new Date(f.createdAt).toLocaleDateString("pt-BR")}
                </small>
              </a>
              <a href={`/api/arquivos/projeto/${f.id}?baixar`} className="adm-icon-btn" aria-label={`Baixar ${f.name}`}>
                ↓
              </a>
              {canEdit && (
                <button
                  type="button"
                  className="adm-icon-btn danger"
                  aria-label={`Excluir ${f.name}`}
                  disabled={removing}
                  onClick={() => {
                    if (window.confirm(`Excluir o arquivo "${f.name}"?`)) startRemove(() => deleteProjectFile(f.id));
                  }}
                >
                  ×
                </button>
              )}
            </li>
          ))}
        </ul>
      )}
    </div>
  );
}
