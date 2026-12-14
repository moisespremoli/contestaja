import { describe, expect, it } from "vitest";
import { toPrefill } from "@/modules/extraction/prefill";
import { extractionSchema, responseJsonSchema, type Extraction } from "@/modules/extraction/schema";

const lida = (notificacao: Record<string, unknown>, avisos: string[] = []): Extraction =>
  extractionSchema.parse({ notificacao, avisos });

const empresa = lida({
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
  entidade_morada: "R. Cardeal Saraiva",
  entidade_codigo_postal: "1070-045",
  entidade_localidade: "Lisboa",
  matricula: "CH-07-SJ",
  data_infracao: "2026-06-06",
  hora_infracao: "02:22",
  velocidade_maxima: 60,
  velocidade_registada: 116,
  velocidade_considerada: 110,
});

describe("leitura automática da notificação", () => {
  it("é tolerante a respostas inesperadas do modelo", () => {
    const x = lida({ entidade_autuante: "POLÍCIA", velocidade_maxima: "60", tipo_via: 3, np: "  " });
    expect(x.notificacao.entidade_autuante).toBeNull(); // valor fora da lista
    expect(x.notificacao.velocidade_maxima).toBe(60); // número em texto
    expect(x.notificacao.tipo_via).toBeNull();
    expect(x.notificacao.np).toBeNull(); // vazio
    expect(x.notificacao.matricula).toBeNull(); // em falta
    expect(extractionSchema.parse({ notificacao: {} }).avisos).toEqual([]);
  });

  it("pede ao modelo todos os campos, aceitando null", () => {
    const schema = responseJsonSchema() as { properties: { notificacao: { properties: Record<string, { type: string[] }>; required: string[] } } };
    const props = schema.properties.notificacao.properties;
    expect(Object.keys(props)).toContain("np");
    expect(props.np.type).toEqual(["string", "null"]);
    expect(schema.properties.notificacao.required).toHaveLength(Object.keys(props).length);
  });

  it("preenche os dados de uma empresa notificada para identificar o condutor", () => {
    const p = toPrefill(empresa);
    expect(p.tipo).toBe("COLETIVA");
    expect(p.requerente).toMatchObject({ denominacao: "CATEGORY PROPOSAL UNIPESSOAL LDA", codigo_postal: "1600-067", localidade: "Lisboa" });
    expect(p.titular.e_requerente).toBe("sim");
    expect(p.veiculo.matricula).toBe("CH-07-SJ");
    expect(p.infracao).toMatchObject({
      np: "894709/2026",
      entidade_numero: "110600100",
      entidade_morada: "R. Cardeal Saraiva",
      velocidade_considerada: "110",
      hora: "02:22",
    });
    expect(p.infracao.numero_auto).toBeUndefined(); // "N/A" não é um n.º de auto
    expect(p.condutor).toEqual({}); // quem conduzia é sempre indicado pelo cliente
  });

  it("pessoa singular: nome e NIF do notificado", () => {
    const p = toPrefill(lida({ notificado_tipo: "SINGULAR", notificado_nome: "Maria Silva", notificado_nif: "123 456 789" }));
    expect(p.requerente).toMatchObject({ nome: "Maria Silva", nif: "123456789" });
  });

  it("não preenche o que não foi lido", () => {
    const p = toPrefill(lida({}));
    expect(p.tipo).toBeUndefined();
    for (const g of ["requerente", "representante", "veiculo", "titular", "condutor", "infracao", "defesa"] as const) {
      expect(p[g]).toEqual({});
    }
  });
});
