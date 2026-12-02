import { describe, expect, it } from "vitest";
import { buildContext } from "@/modules/cases/derive";
import { caseDataSchema, missingDriverFields } from "@/modules/cases/schema";
import { sampleData } from "@/modules/templates/sample";

const pc = () => sampleData("COLETIVA", "EXCESSO_VELOCIDADE");
const ps = () => sampleData("SINGULAR", "EXCESSO_VELOCIDADE");

describe("identificação do condutor", () => {
  it("aceita o NP sem n.º do auto (notificações com 'N/A')", () => {
    const d = ps();
    const r = caseDataSchema.safeParse({ ...d, infracao: { ...d.infracao, numero_auto: "", np: "894709/2026" } });
    expect(r.success).toBe(true);
    const ctx = buildContext(r.data!);
    expect(ctx.flags.tem_numero_auto).toBe(false);
    expect(ctx.flags.tem_np).toBe(true);
  });

  it("exige o n.º do auto ou o NP", () => {
    const d = ps();
    const r = caseDataSchema.safeParse({ ...d, infracao: { ...d.infracao, numero_auto: "", np: "" } });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join("."))).toContain("infracao.numero_auto");
  });

  it("exige os dados completos do condutor quando o titular o identifica", () => {
    const d = ps();
    const r = caseDataSchema.safeParse({ ...d, condutor: { identificacao: "OUTRA_PESSOA", nome: "Condutor" } });
    expect(r.success).toBe(false);
    const paths = r.error!.issues.map((i) => i.path.join("."));
    expect(paths).toEqual(expect.arrayContaining(["condutor.nif", "condutor.morada", "condutor.doc_numero", "condutor.carta_conducao"]));
  });

  it("não exige dados do condutor quando o titular não é o requerente", () => {
    expect(missingDriverFields({ titular: { e_requerente: false }, condutor: { identificacao: "OUTRA_PESSOA" } })).toEqual([]);
  });

  it("representante como condutor: NIF e documento vêm do representante", () => {
    const d = pc();
    const data = caseDataSchema.parse({
      ...d,
      representante: { nome: "Ana Gerente", nif: "123456789", cargo: "gerente", doc_numero: "12345678 9 ZZ1" },
      condutor: { identificacao: "REPRESENTANTE", morada: "Rua X, 1, 1000-001 Lisboa", doc_tipo: "CC", carta_conducao: "L-1" },
    });
    const ctx = buildContext(data);
    expect(ctx.condutor.nome_efetivo).toBe("Ana Gerente");
    expect(ctx.condutor.nif_efetivo).toBe("123456789");
    expect(ctx.condutor.doc_numero_efetivo).toBe("12345678 9 ZZ1");
  });

  it("usa a designação completa da entidade quando indicada", () => {
    const d = ps();
    const data = caseDataSchema.parse({ ...d, infracao: { ...d.infracao, entidade_autuante: "POLICIA_MUNICIPAL", entidade_designacao: "Polícia Municipal de Lisboa" } });
    expect(buildContext(data).infracao.entidade_autuante_extenso).toBe("Polícia Municipal de Lisboa");
    const sem = caseDataSchema.parse({ ...d, infracao: { ...d.infracao, entidade_autuante: "POLICIA_MUNICIPAL" } });
    expect(buildContext(sem).infracao.entidade_autuante_extenso).toBe("Polícia Municipal");
  });
});

describe("dados da notificação conforme o documento", () => {
  it("identificação do condutor: não exige velocidades nem local, exige a morada de resposta", () => {
    const d = ps();
    const base = { ...d, infracao: { ...d.infracao, local: "", velocidade_maxima: "", velocidade_considerada: "", velocidade_registada: "" } };
    expect(caseDataSchema.safeParse(base).success).toBe(true);
    const r = caseDataSchema.safeParse({ ...base, infracao: { ...base.infracao, entidade_morada: "" } });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join("."))).toContain("infracao.entidade_morada");
  });

  it("defesa: exige local e velocidades", () => {
    const d = ps();
    const r = caseDataSchema.safeParse({
      ...d,
      condutor: { identificacao: "REQUERENTE" },
      infracao: { ...d.infracao, local: "", velocidade_maxima: "", velocidade_considerada: "" },
    });
    expect(r.success).toBe(false);
    expect(r.error!.issues.map((i) => i.path.join("."))).toEqual(
      expect.arrayContaining(["infracao.local", "infracao.velocidade_maxima", "infracao.velocidade_considerada"]),
    );
  });
});
