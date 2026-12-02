"use client";

import { useState } from "react";
import type { Extraction } from "@/modules/extraction/schema";

const ACCEPT = ".pdf,image/jpeg,image/png,image/webp";
const MAX_SIDE = 2000;

/** Reduz fotografias do telemóvel (muitas vezes 4000px+) antes de enviar: mais rápido e dentro dos limites. */
async function shrink(file: File): Promise<File> {
  if (!file.type.startsWith("image/")) return file;
  try {
    const bitmap = await createImageBitmap(file);
    const scale = Math.min(1, MAX_SIDE / Math.max(bitmap.width, bitmap.height));
    if (scale === 1 && file.size < 3 * 1024 * 1024) return file;
    const canvas = document.createElement("canvas");
    canvas.width = Math.round(bitmap.width * scale);
    canvas.height = Math.round(bitmap.height * scale);
    canvas.getContext("2d")!.drawImage(bitmap, 0, 0, canvas.width, canvas.height);
    const blob = await new Promise<Blob | null>((r) => canvas.toBlob(r, "image/jpeg", 0.85));
    return blob ? new File([blob], file.name.replace(/\.\w+$/, "") + ".jpg", { type: "image/jpeg" }) : file;
  } catch {
    return file; // formato que o browser não consegue abrir: o servidor decide
  }
}

function Slot({
  title,
  hint,
  files,
  onChange,
  max,
  required,
}: {
  title: string;
  hint: string;
  files: File[];
  onChange: (f: File[]) => void;
  max: number;
  required?: boolean;
}) {
  return (
    <div className="rounded-2xl border border-ink-200 p-4">
      <p className="font-medium">
        {title} {!required && <span className="font-normal text-ink-400">(opcional)</span>}
      </p>
      <p className="mt-0.5 text-xs text-ink-500">{hint}</p>
      <div className="mt-3 flex flex-wrap items-center gap-2">
        <label className="btn btn-ghost cursor-pointer !py-2 text-sm">
          {files.length ? "Adicionar mais" : "Escolher ficheiros ou tirar foto"}
          <input
            type="file"
            multiple
            accept={ACCEPT}
            className="sr-only"
            onChange={(e) => {
              onChange([...files, ...Array.from(e.target.files ?? [])].slice(0, max));
              e.target.value = "";
            }}
          />
        </label>
        {files.map((f, i) => (
          <span key={i} className="inline-flex items-center gap-1 rounded-full bg-ink-100 px-3 py-1 text-xs">
            {f.name.length > 24 ? f.name.slice(0, 21) + "…" : f.name}
            <button type="button" aria-label={`Remover ${f.name}`} className="text-ink-500" onClick={() => onChange(files.filter((_, j) => j !== i))}>
              ×
            </button>
          </span>
        ))}
      </div>
    </div>
  );
}

export function AutoFill({ onResult }: { onResult: (data: Extraction, notificacao: File[]) => void }) {
  const [notificacao, setNotificacao] = useState<File[]>([]);
  const [requerente, setRequerente] = useState<File[]>([]);
  const [condutor, setCondutor] = useState<File[]>([]);
  const [consent, setConsent] = useState(false);
  const [busy, setBusy] = useState(false);
  const [error, setError] = useState<string | null>(null);

  async function read() {
    setError(null);
    if (!notificacao.length) return setError("Carregue a notificação (todas as páginas).");
    if (!consent) return setError("Autorize a leitura automática para continuar.");
    setBusy(true);
    try {
      const body = new FormData();
      body.set("consent", "true");
      const groups = { notificacao, requerente, condutor };
      const shrunk: Record<string, File[]> = {};
      for (const [k, list] of Object.entries(groups)) {
        shrunk[k] = await Promise.all(list.map(shrink));
        shrunk[k].forEach((f) => body.append(k, f));
      }
      const res = await fetch("/api/extract", { method: "POST", body });
      const json = await res.json().catch(() => ({}));
      if (!res.ok) throw new Error(json.error ?? "Não foi possível ler os documentos.");
      onResult(json.data as Extraction, shrunk.notificacao);
    } catch (e) {
      setError(e instanceof Error ? e.message : "Não foi possível ler os documentos.");
    } finally {
      setBusy(false);
    }
  }

  return (
    <div className="space-y-4 rounded-2xl border-2 border-brand-500/40 bg-brand-50/40 p-5">
      <div>
        <h3 className="text-lg font-semibold">Mais rápido: carregue a notificação</h3>
        <p className="mt-1 text-sm text-ink-600">
          Lemos os documentos e preenchemos o formulário por si. No fim só confirma os dados e completa o que faltar.
        </p>
      </div>
      <Slot title="Notificação" hint="Todas as páginas, em PDF ou fotografia legível." files={notificacao} onChange={setNotificacao} max={4} required />
      <Slot
        title="O seu Cartão de Cidadão"
        hint="Frente e verso. Se a notificação é para uma empresa, o do representante legal."
        files={requerente}
        onChange={setRequerente}
        max={2}
      />
      <Slot
        title="Documentos de quem conduzia"
        hint="Se era outra pessoa: Cartão de Cidadão (frente e verso) e carta de condução."
        files={condutor}
        onChange={setCondutor}
        max={4}
      />
      <label className="flex items-start gap-3 text-sm text-ink-700">
        <input type="checkbox" className="mt-1" checked={consent} onChange={(e) => setConsent(e.target.checked)} />
        <span>
          Autorizo que estes documentos sejam lidos automaticamente por um serviço de inteligência artificial (Anthropic), apenas para
          preencher o formulário. As fotografias dos documentos de identificação não ficam guardadas. Ver a{" "}
          <a href="/privacidade" target="_blank" className="underline">política de privacidade</a>.
        </span>
      </label>
      {error && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{error}</p>}
      <button type="button" onClick={read} disabled={busy} className="btn btn-accent w-full sm:w-auto">
        {busy ? "A ler os documentos… (até 1 minuto)" : "Ler documentos e preencher"}
      </button>
    </div>
  );
}
