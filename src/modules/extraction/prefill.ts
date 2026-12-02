import type { Extraction } from "./schema";

/** Valores a pré-preencher no formulário, por grupo (strings, como no estado do formulário). */
export type Prefill = {
  tipo?: "SINGULAR" | "COLETIVA";
  requerente: Record<string, string>;
  representante: Record<string, string>;
  veiculo: Record<string, string>;
  titular: Record<string, string>;
  condutor: Record<string, string>;
  infracao: Record<string, string>;
  defesa: Record<string, string>;
};

const norm = (s: string | null | undefined) =>
  (s ?? "")
    .normalize("NFD")
    .replace(/[̀-ͯ]/g, "")
    .toLowerCase()
    .replace(/\s+/g, " ")
    .trim();

/** Mesma pessoa? Compara nomes ignorando acentos/maiúsculas; aceita nomes abreviados (primeiro + último). */
export function sameName(a?: string | null, b?: string | null) {
  const x = norm(a).split(" ").filter(Boolean);
  const y = norm(b).split(" ").filter(Boolean);
  if (!x.length || !y.length) return false;
  return x[0] === y[0] && x[x.length - 1] === y[y.length - 1];
}

const digits = (s?: string | null) => (s ?? "").replace(/\D/g, "");
const isIso = (s?: string | null) => !!s && /^\d{4}-\d{2}-\d{2}$/.test(s);

function put(target: Record<string, string>, key: string, value: string | number | null | undefined) {
  if (value === null || value === undefined) return;
  const v = String(value).trim();
  if (v) target[key] = v;
}

/** Converte o resultado da leitura em valores do formulário. Nunca preenche o que não foi lido. */
export function toPrefill(x: Extraction): Prefill {
  const n = x.notificacao;
  const p: Prefill = { requerente: {}, representante: {}, veiculo: {}, titular: {}, condutor: {}, infracao: {}, defesa: {} };
  p.tipo = n.notificado_tipo ?? undefined;
  const doc = x.documento_requerente;

  // Requerente (o notificado). A morada da carta tem prioridade: é a que consta do processo.
  if (p.tipo === "COLETIVA") {
    put(p.requerente, "denominacao", n.notificado_nome);
    if (digits(n.notificado_nif).length === 9) put(p.requerente, "nipc", digits(n.notificado_nif));
    if (doc) {
      put(p.representante, "nome", doc.nome);
      if (digits(doc.nif).length === 9) put(p.representante, "nif", digits(doc.nif));
      put(p.representante, "doc_numero", doc.doc_numero);
    }
  } else {
    put(p.requerente, "nome", doc?.nome ?? n.notificado_nome);
    const nif = digits(doc?.nif) || digits(n.notificado_nif);
    if (nif.length === 9) put(p.requerente, "nif", nif);
    if (doc) {
      put(p.requerente, "doc_tipo", doc.doc_tipo);
      put(p.requerente, "doc_numero", doc.doc_numero);
      if (isIso(doc.doc_validade)) put(p.requerente, "doc_validade", doc.doc_validade);
      put(p.requerente, "doc_emitente", doc.doc_emitente);
    }
  }
  put(p.requerente, "morada", n.notificado_morada);
  put(p.requerente, "codigo_postal", n.notificado_codigo_postal);
  put(p.requerente, "localidade", n.notificado_localidade);

  // Veículo
  put(p.veiculo, "matricula", n.matricula);
  put(p.veiculo, "marca_modelo", n.marca_modelo);

  // Uma notificação para identificar o condutor é dirigida ao titular do veículo.
  if (n.tipo_notificacao === "IDENTIFICACAO_CONDUTOR") p.titular.e_requerente = "sim";

  // Condutor (documentos de quem conduzia)
  const c = x.condutor;
  if (c) {
    put(p.condutor, "morada", c.morada);
    put(p.condutor, "carta_conducao", c.carta_conducao);
    put(p.condutor, "doc_tipo", c.doc_tipo);
    put(p.condutor, "doc_numero", c.doc_numero);
    put(p.condutor, "doc_emitente", c.doc_emitente);
    const condutorERepresentante = p.tipo === "COLETIVA" && sameName(c.nome, doc?.nome);
    const condutorERequerente = p.tipo !== "COLETIVA" && sameName(c.nome, p.requerente.nome);
    if (condutorERepresentante) {
      p.condutor.identificacao = "REPRESENTANTE";
    } else if (!condutorERequerente && c.nome) {
      p.condutor.identificacao = "OUTRA_PESSOA";
      put(p.condutor, "nome", c.nome);
      if (digits(c.nif).length === 9) put(p.condutor, "nif", digits(c.nif));
    }
  }

  // Infração
  put(p.infracao, "entidade_autuante", n.entidade_autuante);
  put(p.infracao, "entidade_designacao", n.entidade_designacao);
  put(p.infracao, "entidade_numero", n.entidade_numero);
  put(p.infracao, "np", n.np);
  if (n.numero_auto && !/^n\/?a$/i.test(n.numero_auto.trim())) put(p.infracao, "numero_auto", n.numero_auto);
  put(p.infracao, "entidade_morada", n.entidade_morada);
  put(p.infracao, "entidade_codigo_postal", n.entidade_codigo_postal);
  put(p.infracao, "entidade_localidade", n.entidade_localidade);
  if (isIso(n.data_infracao)) put(p.infracao, "data", n.data_infracao);
  if (n.hora_infracao && /^\d{2}:\d{2}$/.test(n.hora_infracao)) put(p.infracao, "hora", n.hora_infracao);
  put(p.infracao, "local", n.local_infracao);
  put(p.infracao, "velocidade_maxima", n.velocidade_maxima);
  put(p.infracao, "velocidade_registada", n.velocidade_registada);
  put(p.infracao, "velocidade_considerada", n.velocidade_considerada);
  put(p.infracao, "tipo_via", n.tipo_via);
  put(p.infracao, "meio_detecao", n.meio_detecao);
  if (isIso(n.data_notificacao)) put(p.infracao, "data_notificacao", n.data_notificacao);

  // Elementos para a defesa (só usados se a minuta os incluir)
  put(p.defesa, "normas_infringidas", n.normas_infringidas);
  put(p.defesa, "auto_equipamento", n.equipamento);
  if (isIso(n.data_ultima_verificacao)) put(p.defesa, "data_ultima_verificacao", n.data_ultima_verificacao);
  return p;
}
