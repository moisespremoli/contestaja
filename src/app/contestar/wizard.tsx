"use client";

import { useRouter } from "next/navigation";
import { useMemo, useState } from "react";
import type { ZodError } from "zod";
import { ChoiceCards, Field, masks, SelectInput, TextInput } from "@/components/form-fields";
import {
  CONDUTOR_OPCOES,
  DOC_TIPOS,
  ENTIDADES_AUTUANTES,
  MEIOS_DETECAO,
  TIPOS_VIA,
  condutorSchema,
  consentSchema,
  infracaoSchema,
  missingDriverFields,
  missingInfractionFields,
  needsDriverIdentification,
  representanteSchema,
  requerenteColetivaSchema,
  requerenteSingularSchema,
  titularSchema,
  veiculoSchema,
} from "@/modules/cases/schema";
import { toPrefill, type Prefill } from "@/modules/extraction/prefill";
import type { Extraction } from "@/modules/extraction/schema";
import { AutoFill } from "./autofill";

const STEPS = ["Situação", "Os seus dados", "Notificação", "Confirmação"];
const MAX_FILE = 10 * 1024 * 1024;
const ACCEPT = ["application/pdf", "image/jpeg", "image/png"];

type Errors = Record<string, string>;

const empty = {
  tipo: "" as "" | "SINGULAR" | "COLETIVA",
  requerente: {
    nome: "", nif: "", doc_tipo: "CC", doc_numero: "", doc_validade: "", doc_emitente: "",
    denominacao: "", nipc: "", morada: "", codigo_postal: "", localidade: "", email: "", telefone: "",
  },
  representante: { nome: "", nif: "", cargo: "", doc_numero: "" },
  veiculo: { matricula: "", marca_modelo: "" },
  titular: { e_requerente: "" as "" | "sim" | "nao", nome: "", nif: "" },
  condutor: { identificacao: "", nome: "", nif: "", carta_conducao: "", morada: "", doc_tipo: "CC", doc_numero: "", doc_emitente: "" },
  infracao: {
    numero_auto: "", data: "", hora: "", local: "", tipo_via: "NAO_SEI", meio_detecao: "NAO_SEI",
    velocidade_maxima: "", velocidade_registada: "", velocidade_considerada: "",
    entidade_autuante: "", entidade_autuante_outra: "", entidade_designacao: "", data_notificacao: "", data_rececao: "",
    np: "", entidade_numero: "", entidade_morada: "", entidade_codigo_postal: "", entidade_localidade: "",
  },
  adicional: { descricao: "", observacoes: "" },
  defesa: {
    normas_infringidas: "",
    foto_ilegivel: false,
    auto_equipamento: "",
    data_ultima_verificacao: "",
    sem_antecedentes: false,
    anos_carta: "",
    boas_condicoes: false,
    nao_pagou: false,
    pede_dispensa_sancao: false,
    unico_condutor_agregado: false,
    necessidade_carta: "",
  },
};
type FormState = typeof empty;

/** Junta os valores lidos dos documentos, sem nunca apagar o que o cliente já escreveu. */
function mergePrefill(f: FormState, p: Prefill): FormState {
  const fill = <T extends object>(cur: T, add: Record<string, string>): T => {
    const out = { ...cur } as Record<string, unknown>;
    for (const [k, v] of Object.entries(add)) if (k in out && (out[k] === "" || out[k] === undefined)) out[k] = v;
    return out as T;
  };
  return {
    ...f,
    tipo: f.tipo || p.tipo || "",
    requerente: fill(f.requerente, p.requerente),
    representante: fill(f.representante, p.representante),
    veiculo: fill(f.veiculo, p.veiculo),
    titular: fill(f.titular, p.titular),
    condutor: fill(f.condutor, p.condutor),
    infracao: fill(f.infracao, p.infracao),
    defesa: fill(f.defesa, p.defesa),
  };
}

function toErrors(prefix: string, err: ZodError): Errors {
  const out: Errors = {};
  for (const i of err.issues) {
    const key = [prefix, ...i.path].filter(Boolean).join(".");
    out[key] ??= i.message;
  }
  return out;
}

function buildPayload(f: FormState) {
  const r = f.requerente;
  const contactos = { morada: r.morada, codigo_postal: r.codigo_postal, localidade: r.localidade, email: r.email, telefone: r.telefone };
  const requerente =
    f.tipo === "COLETIVA"
      ? { tipo: "COLETIVA" as const, denominacao: r.denominacao, nipc: r.nipc, ...contactos }
      : { tipo: "SINGULAR" as const, nome: r.nome, nif: r.nif, doc_tipo: r.doc_tipo, doc_numero: r.doc_numero, doc_validade: r.doc_validade, doc_emitente: r.doc_emitente, ...contactos };
  return {
    categoria: "EXCESSO_VELOCIDADE",
    requerente,
    representante: f.tipo === "COLETIVA" ? f.representante : undefined,
    veiculo: f.veiculo,
    titular: { e_requerente: f.titular.e_requerente === "sim", nome: f.titular.nome, nif: f.titular.nif },
    condutor:
      f.condutor.identificacao === "OUTRA_PESSOA"
        ? f.condutor
        : f.condutor.identificacao === "REPRESENTANTE"
          ? // Nome e NIF vêm do representante; aqui só os restantes dados do condutor.
            { ...f.condutor, nome: "", nif: "" }
          : { identificacao: f.condutor.identificacao },
    infracao: f.infracao,
    adicional: f.adicional,
    defesa: f.defesa,
  };
}

export function Wizard({ priceLabel, autoFill = false }: { priceLabel: string; autoFill?: boolean }) {
  const router = useRouter();
  const [step, setStep] = useState(0);
  const [f, setF] = useState<FormState>(empty);
  const [errors, setErrors] = useState<Errors>({});
  const [notificacao, setNotificacao] = useState<File | null>(null);
  const [documentos, setDocumentos] = useState<File[]>([]);
  const [consent, setConsent] = useState({ privacidade: false, termos: false, avisos: false, revisao: false });
  const [submitting, setSubmitting] = useState(false);
  const [serverError, setServerError] = useState<string | null>(null);
  // Modo "documentos lidos": salta os passos já completos (tudo é revisto no resumo final).
  const [autoMode, setAutoMode] = useState(false);
  const [avisos, setAvisos] = useState<string[]>([]);

  const isPC = f.tipo === "COLETIVA";
  const payload = useMemo(() => buildPayload(f), [f]);

  function set<G extends keyof FormState>(group: G, field: string, value: string) {
    setF((prev) => ({ ...prev, [group]: { ...(prev[group] as object), [field]: value } }));
    setErrors((e) => {
      const rest = { ...e };
      delete rest[`${String(group)}.${field}`];
      return rest;
    });
  }

  const err = (k: string) => errors[k];
  const setDefesa = (patch: Partial<FormState["defesa"]>) => setF((p) => ({ ...p, defesa: { ...p.defesa, ...patch } }));
  // Quem não conduzia e é titular recebe a identificação do condutor — as perguntas da defesa não se aplicam.
  const isIdentificacao = needsDriverIdentification({ titular: { e_requerente: f.titular.e_requerente === "sim" }, condutor: f.condutor });

  /** Valida um passo; por omissão o estado atual (ou outro, ex.: logo após ler os documentos). */
  function validate(s: number, st: FormState = f): Errors {
    const e: Errors = {};
    const pl = st === f ? payload : buildPayload(st);
    const pc = st.tipo === "COLETIVA";
    const run = (prefix: string, schema: { safeParse: (v: unknown) => { success: boolean; error?: ZodError } }, value: unknown) => {
      const r = schema.safeParse(value);
      if (!r.success && r.error) Object.assign(e, toErrors(prefix, r.error));
    };
    const ctx = { titular: { e_requerente: st.titular.e_requerente === "sim" }, condutor: pl.condutor, representante: pl.representante };
    if (s === 0) {
      if (!st.tipo) e.tipo = "Escolha uma opção para continuar";
      else if (!st.titular.e_requerente) e["titular.e_requerente"] = "Indique se o veículo é seu";
      else {
        run("titular", titularSchema, pl.titular);
        if (!st.condutor.identificacao) e["condutor.identificacao"] = "Indique quem conduzia o veículo";
      }
    }
    if (s === 1) {
      run("requerente", pc ? requerenteColetivaSchema : requerenteSingularSchema, pl.requerente);
      if (pc) run("representante", representanteSchema, st.representante);
      run("condutor", condutorSchema, st.condutor);
      for (const [k, msg] of missingDriverFields(ctx)) e[`condutor.${k}`] ??= msg;
    }
    if (s === 2) {
      run("veiculo", veiculoSchema, st.veiculo);
      run("infracao", infracaoSchema, st.infracao);
      for (const [k, msg] of missingInfractionFields({ ...ctx, infracao: st.infracao })) e[`infracao.${k}`] ??= msg;
      const all = [notificacao, ...documentos].filter(Boolean) as File[];
      if (all.some((x) => x.size > MAX_FILE)) e.files = "Cada ficheiro pode ter no máximo 10 MB.";
      if (all.some((x) => !ACCEPT.includes(x.type))) e.files = "Apenas PDF, JPG ou PNG.";
      if (documentos.length > 5) e.files = "Máximo de 5 documentos complementares.";
    }
    if (s === 3) {
      run("consent", consentSchema, { ...consent, revisao: consent.revisao || undefined });
      if (autoMode && !consent.revisao) e["consent.revisao"] = "Confirme que reviu os dados preenchidos automaticamente";
    }
    return e;
  }

  /** Em modo automático (documentos lidos), salta os passos já completos; a defesa mostra sempre as circunstâncias. */
  function nextStepFrom(from: number) {
    for (let s = from + 1; s < STEPS.length - 1; s++) {
      if (s === 2 && !isIdentificacao) return s;
      if (Object.keys(validate(s)).length > 0) return s;
    }
    return STEPS.length - 1;
  }

  function goTo(s: number) {
    setStep(s);
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function next() {
    const e = validate(step);
    setErrors(e);
    if (Object.keys(e).length > 0) return;
    goTo(autoMode ? nextStepFrom(step) : Math.min(step + 1, STEPS.length - 1));
  }

  function applyExtraction(data: Extraction, files: File[]) {
    const merged = mergePrefill(f, toPrefill(data));
    setF(merged);
    setAvisos(data.avisos ?? []);
    const usable = files.filter((x) => ACCEPT.includes(x.type) && x.size <= MAX_FILE);
    if (usable[0]) setNotificacao(usable[0]);
    if (usable.length > 1) setDocumentos((d) => [...usable.slice(1), ...d].slice(0, 5));
    setAutoMode(true);
    setErrors({});
    // Fica no primeiro passo: quem é o titular e quem conduzia têm sempre de ser confirmados pelo cliente.
    window.scrollTo({ top: 0, behavior: "smooth" });
  }

  function back() {
    setErrors({});
    setStep((s) => Math.max(0, s - 1));
  }

  const autoBanner = autoMode && step <= 2 && (
    <div className="mb-6 space-y-2 rounded-xl bg-brand-50 p-3 text-sm text-ink-700">
      <p>
        Preenchemos estes dados a partir da notificação. <b>Confirme se estão corretos</b> e complete o que faltar.
      </p>
      {avisos.length > 0 && (
        <ul className="list-disc pl-5 text-amber-800">
          {avisos.map((a) => (
            <li key={a}>{a}</li>
          ))}
        </ul>
      )}
    </div>
  );

  async function submit() {
    const e = validate(STEPS.length - 1);
    setErrors(e);
    if (Object.keys(e).length) return;
    setSubmitting(true);
    setServerError(null);
    const body = new FormData();
    body.set("data", JSON.stringify(payload));
    body.set("consent", JSON.stringify({ ...consent, revisao: consent.revisao || undefined }));
    if (autoMode) body.set("autofill", "1");
    if (notificacao) body.append("notificacao", notificacao);
    documentos.forEach((d) => body.append("documentos", d));
    try {
      const res = await fetch("/api/cases", { method: "POST", body });
      const json = await res.json();
      if (!res.ok) {
        setServerError(json.error ?? "Não foi possível submeter o pedido.");
        if (json.fieldErrors) setErrors(json.fieldErrors);
        setSubmitting(false);
        return;
      }
      router.push(`/p/${json.token}`);
    } catch {
      setServerError("Erro de ligação. Tente novamente.");
      setSubmitting(false);
    }
  }

  const progress = ((step + 1) / STEPS.length) * 100;

  return (
    <div className="mx-auto w-full max-w-3xl">
      {/* Progresso */}
      <div className="mb-8">
        <div className="flex items-center justify-between text-sm">
          <span className="font-medium text-ink-900">
            Passo {step + 1} de {STEPS.length} · {STEPS[step]}
          </span>
          <span className="text-ink-400">{Math.round(progress)}%</span>
        </div>
        <div className="mt-3 h-1.5 overflow-hidden rounded-full bg-ink-100">
          <div className="h-full rounded-full bg-brand-500 transition-all duration-500" style={{ width: `${progress}%` }} />
        </div>
        <ol className="mt-4 hidden grid-cols-4 gap-2 text-[11px] text-ink-400 sm:grid">
          {STEPS.map((s, i) => (
            <li key={s} className={i <= step ? "font-medium text-ink-700" : ""}>
              {s}
            </li>
          ))}
        </ol>
      </div>

      <div className="card p-5 sm:p-8">
        {autoBanner}
        {step === 0 && (
          <section className="space-y-7">
            {autoFill && !autoMode && <AutoFill onResult={applyExtraction} />}
            {autoFill && !autoMode && <p className="text-center text-sm text-ink-400">ou preencha manualmente</p>}
            {autoMode && !f.tipo && (
              <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                Lemos a notificação, mas não conseguimos confirmar se é dirigida a uma pessoa ou a uma empresa. Escolha abaixo.
              </p>
            )}
            <div className="space-y-3">
              <div>
                <h2 className="text-xl font-semibold">A notificação está em nome de…</h2>
                <p className="mt-1 text-sm text-ink-500">Três perguntas rápidas para sabermos que documento preparar.</p>
              </div>
              <ChoiceCards
                value={f.tipo}
                onChange={(v) => {
                  setF((p) => ({ ...p, tipo: v, condutor: { ...p.condutor, identificacao: "" } }));
                  setErrors({});
                }}
                error={err("tipo")}
                options={[
                  { value: "SINGULAR", title: "Uma pessoa", description: "Em meu nome pessoal." },
                  { value: "COLETIVA", title: "Uma empresa", description: "Respondo como representante legal." },
                ]}
              />
            </div>

            {f.tipo && (
              <div className="space-y-3">
                <p className="label !mb-0">O veículo é {isPC ? "da empresa" : "seu"}?</p>
                <ChoiceCards
                  value={f.titular.e_requerente}
                  onChange={(v) => set("titular", "e_requerente", v)}
                  error={err("titular.e_requerente")}
                  options={[
                    { value: "sim", title: isPC ? "Sim, é da empresa" : "Sim, é meu" },
                    { value: "nao", title: "Não, é de outra pessoa ou entidade" },
                  ]}
                />
                {f.titular.e_requerente === "nao" && (
                  <div className="grid gap-5 sm:grid-cols-2">
                    <Field label="Nome do titular do veículo" error={err("titular.nome")}>
                      <TextInput value={f.titular.nome} onChange={(v) => set("titular", "nome", v)} error={!!err("titular.nome")} />
                    </Field>
                    <Field label="NIF do titular" optional error={err("titular.nif")}>
                      <TextInput value={f.titular.nif} onChange={(v) => set("titular", "nif", v)} mask={masks.digits(9)} inputMode="numeric" />
                    </Field>
                  </div>
                )}
              </div>
            )}

            {f.tipo && f.titular.e_requerente && (
              <div className="space-y-3">
                <Field label="Quem conduzia no momento da infração?" error={err("condutor.identificacao")}>
                  <SelectInput
                    value={f.condutor.identificacao}
                    onChange={(v) => set("condutor", "identificacao", v)}
                    placeholder="Selecione…"
                    error={!!err("condutor.identificacao")}
                    options={
                      isPC
                        ? { REPRESENTANTE: "O representante legal (eu)", OUTRA_PESSOA: "Outra pessoa (ex.: funcionário)", NAO_IDENTIFICADO: CONDUTOR_OPCOES.NAO_IDENTIFICADO }
                        : { REQUERENTE: "Era eu", OUTRA_PESSOA: "Outra pessoa", NAO_IDENTIFICADO: CONDUTOR_OPCOES.NAO_IDENTIFICADO }
                    }
                  />
                </Field>
                {f.condutor.identificacao && f.titular.e_requerente === "sim" && f.condutor.identificacao !== "NAO_IDENTIFICADO" && (
                  <div className="rounded-xl bg-ink-50 p-3 text-sm text-ink-700">
                    {isIdentificacao ? (
                      <>
                        Vamos preparar a <b>identificação do condutor</b>: indica à entidade quem conduzia, para o processo seguir contra essa pessoa.
                      </>
                    ) : (
                      <>
                        Vamos preparar a <b>defesa escrita</b> (contestação) da infração.
                      </>
                    )}
                  </div>
                )}
                {f.titular.e_requerente === "nao" && f.condutor.identificacao && f.condutor.identificacao !== "REQUERENTE" && (
                  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                    Normalmente, a resposta é apresentada pelo titular do veículo ou por quem conduzia. Como não é nenhum deles, o seu
                    caso não terá uma minuta automática e será indicado para análise — não será cobrado nada.
                  </p>
                )}
                {f.condutor.identificacao === "NAO_IDENTIFICADO" && (
                  <p className="rounded-xl bg-amber-50 p-3 text-sm text-amber-800">
                    A não identificação do condutor pode ter consequências próprias (coima ao titular). Confirme na notificação as
                    instruções e prazos aplicáveis.
                  </p>
                )}
              </div>
            )}
          </section>
        )}

        {step === 1 && (
          <section className="space-y-6">
            <h2 className="text-xl font-semibold">{isPC ? "Dados da empresa" : "Os seus dados"}</h2>
            <div className="grid gap-5 sm:grid-cols-2">
              {isPC ? (
                <>
                  <Field label="Denominação social" error={err("requerente.denominacao")} className="sm:col-span-2">
                    <TextInput value={f.requerente.denominacao} onChange={(v) => set("requerente", "denominacao", v)} error={!!err("requerente.denominacao")} autoComplete="organization" />
                  </Field>
                  <Field label="NIPC" error={err("requerente.nipc")}>
                    <TextInput value={f.requerente.nipc} onChange={(v) => set("requerente", "nipc", v)} mask={masks.digits(9)} inputMode="numeric" error={!!err("requerente.nipc")} />
                  </Field>
                </>
              ) : (
                <>
                  <Field label="Nome completo" error={err("requerente.nome")} className="sm:col-span-2">
                    <TextInput value={f.requerente.nome} onChange={(v) => set("requerente", "nome", v)} error={!!err("requerente.nome")} autoComplete="name" />
                  </Field>
                  <Field label="NIF" error={err("requerente.nif")}>
                    <TextInput value={f.requerente.nif} onChange={(v) => set("requerente", "nif", v)} mask={masks.digits(9)} inputMode="numeric" error={!!err("requerente.nif")} />
                  </Field>
                  <Field label="Documento de identificação" error={err("requerente.doc_tipo")}>
                    <SelectInput value={f.requerente.doc_tipo} onChange={(v) => set("requerente", "doc_tipo", v)} options={DOC_TIPOS} />
                  </Field>
                  <Field label="N.º do documento" error={err("requerente.doc_numero")} hint="Ex.: 12345678 9 ZZ1">
                    <TextInput value={f.requerente.doc_numero} onChange={(v) => set("requerente", "doc_numero", v.toUpperCase())} error={!!err("requerente.doc_numero")} />
                  </Field>
                </>
              )}
              <Field label={isPC ? "Sede (rua e n.º)" : "Morada (rua e n.º)"} error={err("requerente.morada")} className="sm:col-span-2">
                <TextInput value={f.requerente.morada} onChange={(v) => set("requerente", "morada", v)} error={!!err("requerente.morada")} autoComplete="street-address" />
              </Field>
              <Field label="Código postal" error={err("requerente.codigo_postal")}>
                <TextInput value={f.requerente.codigo_postal} onChange={(v) => set("requerente", "codigo_postal", v)} mask={masks.postal} placeholder="0000-000" inputMode="numeric" error={!!err("requerente.codigo_postal")} autoComplete="postal-code" />
              </Field>
              <Field label="Localidade" error={err("requerente.localidade")}>
                <TextInput value={f.requerente.localidade} onChange={(v) => set("requerente", "localidade", v)} error={!!err("requerente.localidade")} autoComplete="address-level2" />
              </Field>
              <Field label="Email" error={err("requerente.email")} hint="Enviamos o documento para este email.">
                <TextInput type="email" value={f.requerente.email} onChange={(v) => set("requerente", "email", v.trim())} error={!!err("requerente.email")} autoComplete="email" />
              </Field>
              <Field label="Telemóvel" error={err("requerente.telefone")}>
                <TextInput type="tel" value={f.requerente.telefone} onChange={(v) => set("requerente", "telefone", v)} mask={masks.phone} placeholder="912 345 678" error={!!err("requerente.telefone")} autoComplete="tel" />
              </Field>
            </div>

            {isPC && (
              <div className="space-y-5 border-t border-ink-100 pt-6">
                <h3 className="font-semibold">Representante legal (quem assina)</h3>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Nome completo" error={err("representante.nome")} className="sm:col-span-2">
                    <TextInput value={f.representante.nome} onChange={(v) => set("representante", "nome", v)} error={!!err("representante.nome")} />
                  </Field>
                  <Field label="NIF" error={err("representante.nif")}>
                    <TextInput value={f.representante.nif} onChange={(v) => set("representante", "nif", v)} mask={masks.digits(9)} inputMode="numeric" error={!!err("representante.nif")} />
                  </Field>
                  <Field label="Cargo" error={err("representante.cargo")} hint="Ex.: gerente, administrador.">
                    <TextInput value={f.representante.cargo} onChange={(v) => set("representante", "cargo", v)} error={!!err("representante.cargo")} />
                  </Field>
                </div>
              </div>
            )}

            {(f.condutor.identificacao === "OUTRA_PESSOA" || f.condutor.identificacao === "REPRESENTANTE") && (
              <div className="space-y-5 border-t border-ink-100 pt-6">
                <div>
                  <h3 className="font-semibold">Quem conduzia{f.condutor.identificacao === "REPRESENTANTE" && f.representante.nome ? `: ${f.representante.nome}` : ""}</h3>
                  {isIdentificacao && (
                    <p className="mt-1 text-sm text-ink-500">Os mesmos dados que a notificação pede no formulário de identificação do condutor.</p>
                  )}
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  {f.condutor.identificacao === "OUTRA_PESSOA" && (
                    <>
                      <Field label="Nome completo" error={err("condutor.nome")} className="sm:col-span-2">
                        <TextInput value={f.condutor.nome} onChange={(v) => set("condutor", "nome", v)} error={!!err("condutor.nome")} />
                      </Field>
                      <Field label="NIF" optional={!isIdentificacao} error={err("condutor.nif")}>
                        <TextInput value={f.condutor.nif} onChange={(v) => set("condutor", "nif", v)} mask={masks.digits(9)} inputMode="numeric" error={!!err("condutor.nif")} />
                      </Field>
                    </>
                  )}
                  <Field label="N.º da carta de condução" optional={!isIdentificacao} error={err("condutor.carta_conducao")}>
                    <TextInput value={f.condutor.carta_conducao} onChange={(v) => set("condutor", "carta_conducao", v.toUpperCase())} error={!!err("condutor.carta_conducao")} />
                  </Field>
                  <Field label="Morada completa" optional={!isIdentificacao} hint="Rua, n.º, código postal e localidade." className="sm:col-span-2" error={err("condutor.morada")}>
                    <TextInput value={f.condutor.morada} onChange={(v) => set("condutor", "morada", v)} error={!!err("condutor.morada")} />
                  </Field>
                  <Field label="Documento de identificação">
                    <SelectInput value={f.condutor.doc_tipo} onChange={(v) => set("condutor", "doc_tipo", v)} options={DOC_TIPOS} />
                  </Field>
                  <Field label="N.º do documento" optional={!isIdentificacao} error={err("condutor.doc_numero")}>
                    <TextInput value={f.condutor.doc_numero} onChange={(v) => set("condutor", "doc_numero", v.toUpperCase())} error={!!err("condutor.doc_numero")} />
                  </Field>
                </div>
              </div>
            )}
          </section>
        )}

        {step === 2 && (
          <section className="space-y-6">
            <div>
              <h2 className="text-xl font-semibold">Dados da notificação</h2>
              <p className="mt-1 text-sm text-ink-500">Copie exatamente como consta na carta que recebeu.</p>
            </div>
            <OndeEncontrar />
            <div className="grid gap-5 sm:grid-cols-2">
              <Field label="NP (n.º de processo)" optional hint="Ex.: 894709/2026" error={err("infracao.np")}>
                <TextInput value={f.infracao.np} onChange={(v) => set("infracao", "np", v.toUpperCase())} />
              </Field>
              <Field label="EA (n.º da entidade)" optional hint="Ex.: 110600100">
                <TextInput value={f.infracao.entidade_numero} onChange={(v) => set("infracao", "entidade_numero", v)} />
              </Field>
              <Field label="N.º do auto" optional hint="Deixe em branco se constar N/A." error={err("infracao.numero_auto")}>
                <TextInput value={f.infracao.numero_auto} onChange={(v) => set("infracao", "numero_auto", v.toUpperCase())} error={!!err("infracao.numero_auto")} />
              </Field>
              <Field label="Matrícula" error={err("veiculo.matricula")}>
                <TextInput value={f.veiculo.matricula} onChange={(v) => set("veiculo", "matricula", v)} mask={masks.plate} placeholder="AA-00-AA" error={!!err("veiculo.matricula")} />
              </Field>
              <Field label="Entidade" error={err("infracao.entidade_autuante")}>
                <SelectInput value={f.infracao.entidade_autuante} onChange={(v) => set("infracao", "entidade_autuante", v)} options={ENTIDADES_AUTUANTES} placeholder="Selecione…" error={!!err("infracao.entidade_autuante")} />
              </Field>
              <Field label="Nome da entidade" optional hint="Ex.: Polícia Municipal de Lisboa." error={err("infracao.entidade_autuante_outra")}>
                <TextInput
                  value={f.infracao.entidade_autuante === "OUTRA" ? f.infracao.entidade_autuante_outra : f.infracao.entidade_designacao}
                  onChange={(v) => set("infracao", f.infracao.entidade_autuante === "OUTRA" ? "entidade_autuante_outra" : "entidade_designacao", v)}
                  error={!!err("infracao.entidade_autuante_outra")}
                />
              </Field>
              <Field
                label="Morada para enviar a resposta"
                optional={!isIdentificacao}
                hint="A que aparece em “Remeter para” na notificação."
                className="sm:col-span-2"
                error={err("infracao.entidade_morada")}
              >
                <TextInput value={f.infracao.entidade_morada} onChange={(v) => set("infracao", "entidade_morada", v)} error={!!err("infracao.entidade_morada")} />
              </Field>
              <Field label="Código postal" optional={!isIdentificacao} error={err("infracao.entidade_codigo_postal")}>
                <TextInput value={f.infracao.entidade_codigo_postal} onChange={(v) => set("infracao", "entidade_codigo_postal", v)} mask={masks.postal} placeholder="0000-000" inputMode="numeric" error={!!err("infracao.entidade_codigo_postal")} />
              </Field>
              <Field label="Localidade" optional={!isIdentificacao} error={err("infracao.entidade_localidade")}>
                <TextInput value={f.infracao.entidade_localidade} onChange={(v) => set("infracao", "entidade_localidade", v)} error={!!err("infracao.entidade_localidade")} />
              </Field>
              <Field label="Data da infração" error={err("infracao.data")}>
                <TextInput type="date" value={f.infracao.data} onChange={(v) => set("infracao", "data", v)} error={!!err("infracao.data")} />
              </Field>
              <Field label="Data em que recebeu a carta" error={err("infracao.data_rececao")} hint="Conta para o prazo de resposta.">
                <TextInput type="date" value={f.infracao.data_rececao} onChange={(v) => set("infracao", "data_rececao", v)} error={!!err("infracao.data_rececao")} />
              </Field>
            </div>

            {!isIdentificacao && (
              <div className="grid gap-5 sm:grid-cols-3">
                <Field label="Local da infração" error={err("infracao.local")} className="sm:col-span-3" hint="Ex.: A1, km 10, sentido Norte–Sul; ou Av. X, Lisboa.">
                  <TextInput value={f.infracao.local} onChange={(v) => set("infracao", "local", v)} error={!!err("infracao.local")} />
                </Field>
                <Field label="Velocidade máxima" error={err("infracao.velocidade_maxima")} hint="Limite no local.">
                  <SpeedInput value={f.infracao.velocidade_maxima} onChange={(v) => set("infracao", "velocidade_maxima", v)} error={!!err("infracao.velocidade_maxima")} />
                </Field>
                <Field label="Velocidade considerada" error={err("infracao.velocidade_considerada")} hint="“Velocidade relevante”.">
                  <SpeedInput value={f.infracao.velocidade_considerada} onChange={(v) => set("infracao", "velocidade_considerada", v)} error={!!err("infracao.velocidade_considerada")} />
                </Field>
                <Field label="Velocidade registada" optional error={err("infracao.velocidade_registada")}>
                  <SpeedInput value={f.infracao.velocidade_registada} onChange={(v) => set("infracao", "velocidade_registada", v)} />
                </Field>
              </div>
            )}

            <Field label="Fotografia ou PDF da notificação" optional hint="Fica junto ao processo. PDF, JPG ou PNG, até 10 MB.">
              <input type="file" accept=".pdf,image/jpeg,image/png" onChange={(e) => setNotificacao(e.target.files?.[0] ?? null)} className="block w-full text-sm file:mr-4 file:rounded-lg file:border-0 file:bg-ink-900 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-white" />
              {notificacao && <p className="mt-1 text-xs text-ink-500">Anexada: {notificacao.name}</p>}
            </Field>
            {err("files") && <p className="text-sm text-red-600">{err("files")}</p>}

            {!isIdentificacao && (
              <details className="rounded-2xl border border-ink-200 p-4">
                <summary className="cursor-pointer font-medium">Mais detalhes (opcional)</summary>
                <div className="mt-4 grid gap-5 sm:grid-cols-2">
                  <Field label="Hora da infração" optional error={err("infracao.hora")}>
                    <TextInput type="time" value={f.infracao.hora} onChange={(v) => set("infracao", "hora", v)} error={!!err("infracao.hora")} />
                  </Field>
                  <Field label="Data da notificação" optional hint="Data que consta no documento.">
                    <TextInput type="date" value={f.infracao.data_notificacao} onChange={(v) => set("infracao", "data_notificacao", v)} />
                  </Field>
                  <Field label="Tipo de via">
                    <SelectInput value={f.infracao.tipo_via} onChange={(v) => set("infracao", "tipo_via", v)} options={TIPOS_VIA} />
                  </Field>
                  <Field label="Meio de deteção">
                    <SelectInput value={f.infracao.meio_detecao} onChange={(v) => set("infracao", "meio_detecao", v)} options={MEIOS_DETECAO} />
                  </Field>
                  <Field label="Marca e modelo do veículo" optional>
                    <TextInput value={f.veiculo.marca_modelo} onChange={(v) => set("veiculo", "marca_modelo", v)} />
                  </Field>
                  <Field label="Descreva o que aconteceu" optional hint="Factos relevantes, de forma objetiva." className="sm:col-span-2">
                    <textarea rows={4} maxLength={5000} className="input" value={f.adicional.descricao} onChange={(e) => set("adicional", "descricao", e.target.value)} />
                  </Field>
                  <Field label="Outros documentos" optional hint="Até 5 ficheiros (PDF, JPG ou PNG)." className="sm:col-span-2">
                    <input type="file" multiple accept=".pdf,image/jpeg,image/png" onChange={(e) => setDocumentos(Array.from(e.target.files ?? []))} className="block w-full text-sm file:mr-4 file:rounded-lg file:border-0 file:bg-ink-100 file:px-4 file:py-2 file:text-sm file:font-semibold file:text-ink-800" />
                  </Field>
                </div>
              </details>
            )}

            {!isIdentificacao && (
              <div className="space-y-5 border-t border-ink-100 pt-6">
                <div>
                  <h3 className="font-semibold">Circunstâncias para a defesa</h3>
                  <p className="mt-1 text-sm text-ink-500">
                    Assinale apenas o que for verdade e puder confirmar. Cada opção inclui no documento um parágrafo previamente
                    elaborado; nada é acrescentado se não assinalar.
                  </p>
                </div>
                <Field label="Normas infringidas indicadas na notificação" optional hint="Copie tal como consta (ex.: artigo e diploma).">
                  <TextInput value={f.defesa.normas_infringidas} onChange={(v) => setDefesa({ normas_infringidas: v })} />
                </Field>
                <div className="space-y-3 text-sm">
                  <Check checked={f.defesa.foto_ilegivel} onChange={(v) => setDefesa({ foto_ilegivel: v })}>
                    A fotografia junta ao auto não permite identificar claramente o veículo ou a matrícula.
                  </Check>
                  <Check checked={f.defesa.sem_antecedentes} onChange={(v) => setDefesa({ sem_antecedentes: v })}>
                    Não tenho antecedentes de contraordenações rodoviárias.
                  </Check>
                  <Check checked={f.defesa.boas_condicoes} onChange={(v) => setDefesa({ boas_condicoes: v })}>
                    No momento, a via tinha boas condições de circulação e a visibilidade era boa.
                  </Check>
                  <Check checked={f.defesa.nao_pagou} onChange={(v) => setDefesa({ nao_pagou: v })}>
                    Não paguei a coima.
                  </Check>
                </div>
                <div className="grid gap-5 sm:grid-cols-2">
                  <Field label="Equipamento (radar) descrito no auto" optional hint="Copie a descrição do equipamento que consta no auto." className="sm:col-span-2">
                    <TextInput value={f.defesa.auto_equipamento} onChange={(v) => setDefesa({ auto_equipamento: v })} />
                  </Field>
                  <Field label="Data da última verificação do equipamento" optional hint="Se constar no auto.">
                    <TextInput type="date" value={f.defesa.data_ultima_verificacao} onChange={(v) => setDefesa({ data_ultima_verificacao: v })} />
                  </Field>
                  <Field label="Há quantos anos tem carta de condução?" optional>
                    <TextInput value={f.defesa.anos_carta} onChange={(v) => setDefesa({ anos_carta: v })} mask={masks.digits(2)} inputMode="numeric" />
                  </Field>
                </div>
                <div className="space-y-3 text-sm">
                  <Check checked={f.defesa.pede_dispensa_sancao} onChange={(v) => setDefesa({ pede_dispensa_sancao: v })}>
                    Pretendo pedir a dispensa ou suspensão da sanção acessória de inibição de conduzir.
                  </Check>
                  {f.defesa.pede_dispensa_sancao && (
                    <div className="space-y-3 pl-7">
                      <Check checked={f.defesa.unico_condutor_agregado} onChange={(v) => setDefesa({ unico_condutor_agregado: v })}>
                        Sou a única pessoa do meu agregado familiar com carta de condução e veículo próprio.
                      </Check>
                      <Field label="Porque precisa da carta de condução?" optional hint="Ex.: deslocações profissionais, família, falta de transportes. Este texto é incluído no documento tal como o escrever.">
                        <textarea rows={4} maxLength={3000} className="input" value={f.defesa.necessidade_carta} onChange={(e) => setDefesa({ necessidade_carta: e.target.value })} />
                      </Field>
                    </div>
                  )}
                </div>
              </div>
            )}
          </section>
        )}

        {step === 3 && (
          <section className="space-y-6">
            <h2 className="text-xl font-semibold">Confirme os seus dados</h2>
            <Summary f={f} files={[notificacao, ...documentos].filter(Boolean).length} onEdit={goTo} />
            {autoMode && (
              <div className="space-y-3 rounded-2xl border border-amber-300 bg-amber-50 p-4 text-sm text-amber-900">
                <p>
                  <b>Atenção:</b> parte destes dados foi preenchida automaticamente a partir da notificação. A leitura automática pode
                  conter erros. Reveja cada linha acima com a notificação à frente — o documento é gerado exatamente com estes dados.
                </p>
                <Check checked={consent.revisao} onChange={(v) => setConsent((c) => ({ ...c, revisao: v }))} error={err("consent.revisao")}>
                  <b>Revi pessoalmente todos os dados</b> e confirmo que correspondem à notificação e aos documentos de identificação.
                </Check>
              </div>
            )}
            <div className="space-y-3 rounded-2xl bg-ink-50 p-4 text-sm">
              <Check checked={consent.avisos} onChange={(v) => setConsent((c) => ({ ...c, avisos: v }))} error={err("consent.avisos")}>
                Compreendo que o serviço prepara um documento personalizado; que devo verificar os dados antes de assinar; que a
                apresentação da defesa e a verificação dos prazos legais são da minha responsabilidade; e que a preparação do documento
                não garante o deferimento da defesa.
              </Check>
              <Check checked={consent.termos} onChange={(v) => setConsent((c) => ({ ...c, termos: v }))} error={err("consent.termos")}>
                Aceito os <a href="/termos" target="_blank" className="underline">termos do serviço</a>.
              </Check>
              <Check checked={consent.privacidade} onChange={(v) => setConsent((c) => ({ ...c, privacidade: v }))} error={err("consent.privacidade")}>
                Li a <a href="/privacidade" target="_blank" className="underline">política de privacidade</a> e autorizo o tratamento dos dados para a preparação do documento.
              </Check>
            </div>
            <p className="text-sm text-ink-500">
              Ao continuar verificamos se existe uma minuta adequada ao seu caso. Só paga ({priceLabel}) se existir.
            </p>
            {serverError && <p className="rounded-xl bg-red-50 p-3 text-sm text-red-700">{serverError}</p>}
          </section>
        )}

        <div className="mt-8 flex flex-col-reverse gap-3 border-t border-ink-100 pt-6 sm:flex-row sm:justify-between">
          {step > 0 ? (
            <button type="button" onClick={back} className="btn btn-ghost">
              Voltar
            </button>
          ) : (
            <span />
          )}
          {step < STEPS.length - 1 ? (
            <button type="button" onClick={next} className="btn btn-primary">
              Continuar
            </button>
          ) : (
            <button type="button" onClick={submit} disabled={submitting} className="btn btn-accent">
              {submitting ? "A verificar…" : "Verificar e continuar"}
            </button>
          )}
        </div>
      </div>
    </div>
  );
}

/** Mostra onde estão o NP, o EA e a morada de resposta numa notificação típica. */
function OndeEncontrar() {
  const hl = "rounded bg-amber-200/70 px-1 font-semibold text-ink-900";
  return (
    <details className="rounded-2xl bg-ink-50 p-4 text-sm">
      <summary className="cursor-pointer font-medium text-ink-700">Onde encontro estes dados na notificação?</summary>
      <div className="mt-3 space-y-3">
        <div className="rounded-xl border border-ink-200 bg-white p-3 font-mono text-[11px] leading-relaxed text-ink-500 sm:text-xs">
          <div className="flex justify-between gap-3">
            <span>POLÍCIA MUNICIPAL DE LISBOA</span>
            <span className="text-right">
              POLÍCIA MUNICIPAL DE LISBOA
              <br />
              <span className={hl}>NP 894709/2026</span> <span className={hl}>EA 110600100</span>
            </span>
          </div>
          <div className="mt-3 border-t border-dashed border-ink-200 pt-2">
            SUA REFERÊNCIA · NP: 894709/2026 · Matrícula: <span className={hl}>AA-00-AA</span>
            <br />
            REMETER PARA › <span className={hl}>R. CARDEAL SARAIVA · 1070-045 LISBOA</span>
          </div>
        </div>
        <ul className="list-disc space-y-1 pl-5 text-ink-600">
          <li><b>NP</b> e <b>EA</b>: no canto superior direito da primeira página.</li>
          <li><b>N.º do auto</b>: nas notificações de identificação do condutor aparece muitas vezes “N/A” — deixe em branco.</li>
          <li><b>Morada para resposta</b>: junto a “Remeter para”, no formulário destacável.</li>
        </ul>
      </div>
    </details>
  );
}

function SpeedInput({ value, onChange, error }: { value: string; onChange: (v: string) => void; error?: boolean }) {
  return (
    <div className="relative">
      <TextInput value={value} onChange={onChange} mask={masks.digits(3)} inputMode="numeric" error={error} />
      <span className="pointer-events-none absolute inset-y-0 right-3.5 flex items-center text-sm text-ink-400">km/h</span>
    </div>
  );
}

function Check({ checked, onChange, error, children }: { checked: boolean; onChange: (v: boolean) => void; error?: string; children: React.ReactNode }) {
  return (
    <label className="flex cursor-pointer gap-3">
      <input type="checkbox" checked={checked} onChange={(e) => onChange(e.target.checked)} className="mt-1 h-4 w-4 shrink-0 accent-ink-900" />
      <span>
        <span className="text-ink-700">{children}</span>
        {error && <span className="mt-1 block text-red-600">{error}</span>}
      </span>
    </label>
  );
}

function Summary({ f, files, onEdit }: { f: FormState; files: number; onEdit: (step: number) => void }) {
  const isPC = f.tipo === "COLETIVA";
  const condutor =
    f.condutor.identificacao === "OUTRA_PESSOA"
      ? f.condutor.nome
      : f.condutor.identificacao === "REPRESENTANTE"
        ? f.representante.nome
        : (CONDUTOR_OPCOES[f.condutor.identificacao as keyof typeof CONDUTOR_OPCOES] ?? "");
  // [rótulo, valor, passo onde se edita]
  const i = f.infracao;
  const rows: [string, string, number][] = [
    ["Notificação em nome de", isPC ? "Empresa" : "Pessoa singular", 0],
    ["Titular do veículo", f.titular.e_requerente === "sim" ? (isPC ? "A empresa" : "O próprio") : f.titular.nome, 0],
    ["Condutor", condutor, 0],
    [isPC ? "Empresa" : "Nome", isPC ? `${f.requerente.denominacao} (NIPC ${f.requerente.nipc})` : `${f.requerente.nome} (NIF ${f.requerente.nif})`, 1],
    ...(isPC ? ([["Representante", `${f.representante.nome}, ${f.representante.cargo}`, 1]] as [string, string, number][]) : []),
    ["Morada", `${f.requerente.morada}, ${f.requerente.codigo_postal} ${f.requerente.localidade}`, 1],
    ["Contactos", `${f.requerente.email} · ${f.requerente.telefone}`, 1],
    ...((f.condutor.identificacao === "OUTRA_PESSOA" || f.condutor.identificacao === "REPRESENTANTE") && f.condutor.carta_conducao
      ? ([["Dados do condutor", [f.condutor.morada, f.condutor.doc_numero && `Doc. ${f.condutor.doc_numero}`, `Carta ${f.condutor.carta_conducao}`].filter(Boolean).join(" · "), 1]] as [string, string, number][])
      : []),
    ["Processo", [i.np && `NP ${i.np}`, i.entidade_numero && `EA ${i.entidade_numero}`, i.numero_auto && `Auto ${i.numero_auto}`].filter(Boolean).join(" · "), 2],
    ["Matrícula", f.veiculo.matricula, 2],
    ["Entidade", [i.entidade_designacao || i.entidade_autuante_outra || (ENTIDADES_AUTUANTES[i.entidade_autuante as keyof typeof ENTIDADES_AUTUANTES] ?? ""), [i.entidade_morada, [i.entidade_codigo_postal, i.entidade_localidade].filter(Boolean).join(" ")].filter(Boolean).join(", ")].filter(Boolean).join(" — "), 2],
    ["Data da infração", `${i.data}${i.hora ? ` ${i.hora}` : ""}${i.local ? ` · ${i.local}` : ""}`, 2],
    ...(i.velocidade_maxima ? ([["Velocidades", `máx. ${i.velocidade_maxima} · considerada ${i.velocidade_considerada} km/h`, 2]] as [string, string, number][]) : []),
    ["Carta recebida em", i.data_rececao, 2],
    ["Ficheiros", `${files}`, 2],
  ];
  return (
    <dl className="divide-y divide-ink-100 rounded-2xl border border-ink-100 text-sm">
      {rows.map(([k, v, step]) => (
        <div key={k} className="grid grid-cols-[100px_1fr_auto] gap-3 px-4 py-2.5 sm:grid-cols-[190px_1fr_auto]">
          <dt className="text-ink-500">{k}</dt>
          <dd className="break-words text-ink-900">{v}</dd>
          <button type="button" onClick={() => onEdit(step)} className="self-start text-xs text-ink-500 underline">
            Editar
          </button>
        </div>
      ))}
    </dl>
  );
}
