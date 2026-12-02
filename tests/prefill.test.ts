import { describe, expect, it } from "vitest";
import { sameName, toPrefill } from "@/modules/extraction/prefill";
import type { Extraction } from "@/modules/extraction/schema";

const vazia: Extraction["notificacao"] = {
  tipo_notificacao: null, tipo_infracao: null, notificado_tipo: null, notificado_nome: null, notificado_nif: null,
  notificado_morada: null, notificado_codigo_postal: null, notificado_localidade: null, entidade_autuante: null,
  entidade_designacao: null, entidade_numero: null, np: null, numero_auto: null, entidade_morada: null,
  entidade_codigo_postal: null, entidade_localidade: null, matricula: null, marca_modelo: null, data_infracao: null,
  hora_infracao: null, local_infracao: null, velocidade_maxima: null, velocidade_registada: null, velocidade_considerada: null,
  tipo_via: null, meio_detecao: null, data_notificacao: null, normas_infringidas: null, equipamento: null, data_ultima_verificacao: null,
};

const empresa: Extraction = {
  notificacao: {
    ...vazia,
    tipo_notificacao: "IDENTIFICACAO_CONDUTOR",
    notificado_tipo: "COLETIVA",
    notificado_nome: "CATEGORY PROPOSAL UNIPESSOAL LDA",
    notificado_morada: "Rua Fernando Lopes Graça, 12C",
    notificado_codigo_postal: "1600-067",
    notificado_localidade: "Lisboa",
    entidade_autuante: "POLICIA_MUNICIPAL",
    entidade_designacao: "Polícia Municipal de Lisboa",
    entidade_numero: "110600100",
    np: "894709/2026",
    numero_auto: "N/A",
    matricula: "CH-07-SJ",
    data_infracao: "2026-06-06",
    hora_infracao: "02:22",
    velocidade_maxima: 60,
    velocidade_registada: 116,
    velocidade_considerada: 110,
  },
  documento_requerente: { nome: "Ana Maria Gerente Silva", nif: "123 456 789", doc_tipo: "CC", doc_numero: "12345678 9 ZZ1", doc_validade: null, doc_emitente: null },
  condutor: { nome: "ANA SILVA", nif: null, doc_tipo: "CC", doc_numero: null, doc_emitente: null, morada: null, carta_conducao: "L-1234567 8" },
  avisos: [],
};

describe("pré-preenchimento a partir dos documentos", () => {
  it("compara nomes ignorando acentos, maiúsculas e nomes do meio", () => {
    expect(sameName("Ana Maria Gerente Silva", "ANA SILVA")).toBe(true);
    expect(sameName("José Conceição", "jose conceicao")).toBe(true);
    expect(sameName("Ana Silva", "Rui Silva")).toBe(false);
    expect(sameName(null, "Ana")).toBe(false);
  });

  it("empresa notificada para identificar o condutor (gerente a conduzir)", () => {
    const p = toPrefill(empresa);
    expect(p.tipo).toBe("COLETIVA");
    expect(p.requerente.denominacao).toBe("CATEGORY PROPOSAL UNIPESSOAL LDA");
    expect(p.representante).toMatchObject({ nome: "Ana Maria Gerente Silva", nif: "123456789" });
    expect(p.titular.e_requerente).toBe("sim");
    expect(p.condutor.identificacao).toBe("REPRESENTANTE");
    expect(p.condutor.carta_conducao).toBe("L-1234567 8");
    expect(p.infracao).toMatchObject({ np: "894709/2026", entidade_numero: "110600100", velocidade_considerada: "110", hora: "02:22" });
    expect(p.infracao.numero_auto).toBeUndefined(); // "N/A" não é um número de auto
  });

  it("condutor diferente → outra pessoa, com nome e NIF", () => {
    const p = toPrefill({ ...empresa, condutor: { ...empresa.condutor!, nome: "Rui Costa", nif: "232323232" } });
    expect(p.condutor).toMatchObject({ identificacao: "OUTRA_PESSOA", nome: "Rui Costa", nif: "232323232" });
  });

  it("não preenche o que não foi lido", () => {
    const p = toPrefill({ notificacao: vazia, documento_requerente: null, condutor: null, avisos: [] });
    expect(p.tipo).toBeUndefined();
    for (const g of ["requerente", "representante", "veiculo", "titular", "condutor", "infracao", "defesa"] as const) {
      expect(p[g]).toEqual({});
    }
  });
});
