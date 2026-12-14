import { z } from "zod";

/**
 * Dados lidos automaticamente da notificação (multa). Servem apenas para pré-preencher o formulário,
 * que o cliente revê e confirma expressamente antes de submeter.
 * Cada campo é tolerante: um valor inesperado do modelo passa a null em vez de falhar a leitura.
 */
type FieldSpec = { type: "string" | "integer"; description: string; values?: readonly string[] };

export const NOTIFICACAO_FIELDS = {
  tipo_notificacao: {
    type: "string",
    description: "IDENTIFICACAO_CONDUTOR se pede ao titular que identifique o condutor (art. 171.º CE); AUTO_CONTRAORDENACAO se é o auto/notificação da infração; senão OUTRA",
    values: ["IDENTIFICACAO_CONDUTOR", "AUTO_CONTRAORDENACAO", "OUTRA"],
  },
  tipo_infracao: { type: "string", description: "Ex.: Excesso de velocidade, Estacionamento" },
  notificado_tipo: { type: "string", description: "COLETIVA se o notificado/arguido é uma empresa (Lda, S.A., Unipessoal…); SINGULAR se é uma pessoa", values: ["SINGULAR", "COLETIVA"] },
  notificado_nome: { type: "string", description: "Nome ou denominação do notificado/arguido" },
  notificado_nif: { type: "string", description: "NIF/NIPC do notificado, só se constar" },
  notificado_morada: { type: "string", description: "Rua e número da morada do notificado (destinatário da carta), sem código postal nem localidade" },
  notificado_codigo_postal: { type: "string", description: "Formato 0000-000" },
  notificado_localidade: { type: "string", description: "Localidade do notificado" },
  entidade_autuante: {
    type: "string",
    description: "Tipo de entidade que levantou o auto",
    values: ["ANSR", "GNR", "PSP", "POLICIA_MUNICIPAL", "CAMARA_MUNICIPAL", "OUTRA"],
  },
  entidade_designacao: { type: "string", description: "Designação completa da entidade, ex.: Polícia Municipal de Lisboa" },
  entidade_numero: { type: "string", description: "Código da entidade autuante (EA), ex.: 110600100" },
  np: { type: "string", description: "N.º de processo (NP), ex.: 894709/2026" },
  numero_auto: { type: "string", description: "N.º do auto; null se constar N/A" },
  entidade_morada: { type: "string", description: "Morada para onde enviar a resposta (\"Remeter para\"): só a rua e o n.º, sem código postal nem localidade" },
  entidade_codigo_postal: { type: "string", description: "Código postal da morada de resposta, 0000-000" },
  entidade_localidade: { type: "string", description: "Localidade da morada de resposta" },
  matricula: { type: "string", description: "Matrícula do veículo, formato AA-00-AA" },
  marca_modelo: { type: "string", description: "Marca e modelo do veículo" },
  data_infracao: { type: "string", description: "Data da infração, AAAA-MM-DD" },
  hora_infracao: { type: "string", description: "Hora da infração, HH:MM" },
  local_infracao: { type: "string", description: "Local da infração" },
  velocidade_maxima: { type: "integer", description: "Limite de velocidade no local (km/h)" },
  velocidade_registada: { type: "integer", description: "Velocidade registada pelo radar (km/h)" },
  velocidade_considerada: { type: "integer", description: "Velocidade relevante/considerada, após dedução do erro máximo admissível (km/h)" },
  tipo_via: { type: "string", description: "Tipo de via", values: ["DENTRO_LOCALIDADE", "FORA_LOCALIDADE", "AUTOESTRADA", "VIA_RESERVADA"] },
  meio_detecao: { type: "string", description: "Meio de deteção", values: ["RADAR_FIXO", "RADAR_MOVEL", "RADAR_VELOCIDADE_MEDIA"] },
  data_notificacao: { type: "string", description: "Data de emissão da notificação, AAAA-MM-DD, se constar" },
  normas_infringidas: { type: "string", description: "Normas infringidas, tal como constam" },
  equipamento: { type: "string", description: "Equipamento de medição descrito (marca, modelo, aprovação)" },
  data_ultima_verificacao: { type: "string", description: "Data da última verificação periódica do equipamento, AAAA-MM-DD" },
} as const satisfies Record<string, FieldSpec>;

type Fields = typeof NOTIFICACAO_FIELDS;
type Key = keyof Fields;

function fieldSchema(spec: FieldSpec) {
  if (spec.type === "integer") return z.coerce.number().int().min(0).max(400).nullable().catch(null);
  if (spec.values) return z.enum(spec.values as [string, ...string[]]).nullable().catch(null);
  return z
    .string()
    .trim()
    .max(300)
    .nullable()
    .transform((v) => v || null)
    .catch(null);
}

const notificacaoShape = Object.fromEntries(
  Object.entries(NOTIFICACAO_FIELDS).map(([k, spec]) => [k, fieldSchema(spec).optional().transform((v) => v ?? null)]),
) as unknown as { [K in Key]: z.ZodType<Fields[K] extends { values: readonly (infer V)[] } ? V | null : Fields[K]["type"] extends "integer" ? number | null : string | null> };

export const extractionSchema = z.object({
  notificacao: z.object(notificacaoShape),
  avisos: z.array(z.string().max(300)).max(10).catch([]).default([]),
});

export type Extraction = z.infer<typeof extractionSchema>;

/** Esquema JSON da resposta pedida ao modelo (todos os campos podem ser null). */
export function responseJsonSchema() {
  const properties = Object.fromEntries(
    Object.entries(NOTIFICACAO_FIELDS).map(([k, spec]) => {
      const s: FieldSpec = spec;
      const description = s.values ? `${s.description}. Valores: ${s.values.join(", ")}` : s.description;
      return [k, { type: [s.type, "null"], description }];
    }),
  );
  return {
    type: "object",
    properties: {
      notificacao: { type: "object", properties, required: Object.keys(properties) },
      avisos: {
        type: "array",
        items: { type: "string" },
        description: "Problemas a mostrar ao cliente, em português (ex.: página ilegível, notificação de outro tipo). Lista vazia se não houver.",
      },
    },
    required: ["notificacao", "avisos"],
  };
}
