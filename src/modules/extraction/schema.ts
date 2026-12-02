import { z } from "zod";

/**
 * Dados extraídos automaticamente dos documentos carregados pelo cliente.
 * Todos os campos são opcionais (null quando ilegíveis ou inexistentes): servem apenas para
 * pré-preencher o formulário, que o cliente confirma antes de submeter.
 */
const s = z.string().nullable();

export const extractionSchema = z.object({
  notificacao: z.object({
    tipo_notificacao: z
      .enum(["IDENTIFICACAO_CONDUTOR", "AUTO_CONTRAORDENACAO", "OUTRA"])
      .nullable()
      .describe("IDENTIFICACAO_CONDUTOR se pede ao titular que identifique o condutor (art. 171.º CE)"),
    tipo_infracao: s.describe("Ex.: Excesso de velocidade, Estacionamento"),
    notificado_tipo: z.enum(["SINGULAR", "COLETIVA"]).nullable().describe("COLETIVA se o notificado/arguido é uma empresa (Lda, S.A., Unipessoal…)"),
    notificado_nome: s.describe("Nome ou denominação do notificado/arguido"),
    notificado_nif: s.describe("NIF/NIPC do notificado, só se constar"),
    notificado_morada: s.describe("Rua e número da morada do notificado (sem código postal)"),
    notificado_codigo_postal: s.describe("Formato 0000-000"),
    notificado_localidade: s,
    entidade_autuante: z.enum(["ANSR", "GNR", "PSP", "POLICIA_MUNICIPAL", "CAMARA_MUNICIPAL", "OUTRA"]).nullable(),
    entidade_designacao: s.describe("Designação completa da entidade, ex.: Polícia Municipal de Lisboa"),
    entidade_numero: s.describe("Código da entidade autuante (EA), ex.: 110600100"),
    np: s.describe("N.º de processo (NP), ex.: 894709/2026"),
    numero_auto: s.describe("N.º do auto; null se constar N/A"),
    entidade_morada: s.describe("Morada para onde enviar a resposta (rua), sem código postal"),
    entidade_codigo_postal: s,
    entidade_localidade: s,
    matricula: s.describe("Formato AA-00-AA"),
    marca_modelo: s,
    data_infracao: s.describe("AAAA-MM-DD"),
    hora_infracao: s.describe("HH:MM"),
    local_infracao: s,
    velocidade_maxima: z.number().int().nullable().describe("Limite no local (km/h)"),
    velocidade_registada: z.number().int().nullable().describe("Velocidade registada pelo radar (km/h)"),
    velocidade_considerada: z.number().int().nullable().describe("Velocidade relevante/considerada, após dedução do erro máximo admissível"),
    tipo_via: z.enum(["DENTRO_LOCALIDADE", "FORA_LOCALIDADE", "AUTOESTRADA", "VIA_RESERVADA"]).nullable(),
    meio_detecao: z.enum(["RADAR_FIXO", "RADAR_MOVEL", "RADAR_VELOCIDADE_MEDIA"]).nullable(),
    data_notificacao: s.describe("Data de emissão da notificação, AAAA-MM-DD, se constar"),
    normas_infringidas: s,
    equipamento: s.describe("Equipamento de medição descrito (marca, modelo, aprovação)"),
    data_ultima_verificacao: s.describe("Data da última verificação periódica do equipamento, AAAA-MM-DD"),
  }),
  documento_requerente: z
    .object({
      nome: s,
      nif: s,
      doc_tipo: z.enum(["CC", "BI", "PASSAPORTE", "TITULO_RESIDENCIA"]).nullable(),
      doc_numero: s.describe("N.º do documento tal como impresso"),
      doc_validade: s.describe("AAAA-MM-DD"),
      doc_emitente: s.describe("Ex.: República Portuguesa"),
    })
    .nullable()
    .describe("Documento de identificação do requerente (ou do representante legal da empresa); null se não foi enviado"),
  condutor: z
    .object({
      nome: s,
      nif: s,
      doc_tipo: z.enum(["CC", "BI", "PASSAPORTE", "TITULO_RESIDENCIA"]).nullable(),
      doc_numero: s,
      doc_emitente: s,
      morada: s.describe("Morada completa, se constar num dos documentos"),
      carta_conducao: s.describe("N.º da carta de condução"),
    })
    .nullable()
    .describe("Dados de quem conduzia, a partir do cartão de cidadão e/ou carta de condução; null se não foram enviados"),
  avisos: z.array(z.string()).describe("Problemas a mostrar ao cliente, em português (ex.: documento ilegível, notificação de outro tipo)"),
});

export type Extraction = z.infer<typeof extractionSchema>;
