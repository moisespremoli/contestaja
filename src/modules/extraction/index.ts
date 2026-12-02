import "server-only";
import Anthropic from "@anthropic-ai/sdk";
import { betaZodOutputFormat } from "@anthropic-ai/sdk/helpers/beta/zod";
import { extractionSchema, type Extraction } from "./schema";

export type ExtractionFile = { data: Buffer; type: "application/pdf" | "image/jpeg" | "image/png" | "image/webp" };
export type ExtractionInput = { notificacao: ExtractionFile[]; requerente: ExtractionFile[]; condutor: ExtractionFile[] };

export class ExtractionError extends Error {}

export const extractionEnabled = () => !!process.env.ANTHROPIC_API_KEY;

const MODEL = "claude-opus-5-5";

const SYSTEM = `Extrais dados de notificações de contraordenações rodoviárias portuguesas e de documentos de identificação portugueses, para pré-preencher um formulário que o cliente vai confirmar.
Regras:
- Copia os valores exatamente como constam dos documentos. Nunca inventes nem deduzas: se um valor não existir, estiver ilegível ou constar "N/A", devolve null.
- Datas no formato AAAA-MM-DD; horas HH:MM; códigos postais 0000-000; matrículas AA-00-AA.
- "Velocidade relevante" (após dedução do erro máximo admissível) corresponde a velocidade_considerada.
- No Cartão de Cidadão, o NIF consta no verso ("N.º de Identificação Fiscal"); o n.º do documento é o "N.º do documento"/"Document No." completo.
- A morada do notificado é a do destinatário da carta; a da entidade é a indicada para envio da resposta.
- Em avisos, indica apenas problemas úteis ao cliente (ex.: "A fotografia do verso do cartão está desfocada"). Lista vazia se não houver.`;

function blocks(files: ExtractionFile[]): Anthropic.Beta.BetaContentBlockParam[] {
  return files.map((f) =>
    f.type === "application/pdf"
      ? { type: "document", source: { type: "base64", media_type: "application/pdf", data: f.data.toString("base64") } }
      : { type: "image", source: { type: "base64", media_type: f.type, data: f.data.toString("base64") } },
  );
}

/** Lê os documentos com a API da Claude. Os ficheiros não são guardados pela plataforma. */
export async function extractFromDocuments(input: ExtractionInput): Promise<Extraction> {
  const client = new Anthropic();
  const content: Anthropic.Beta.BetaContentBlockParam[] = [
    { type: "text", text: "NOTIFICAÇÃO (todas as páginas):" },
    ...blocks(input.notificacao),
  ];
  if (input.requerente.length) {
    content.push({ type: "text", text: "DOCUMENTO DE IDENTIFICAÇÃO DO REQUERENTE (ou do representante legal da empresa):" }, ...blocks(input.requerente));
  }
  if (input.condutor.length) {
    content.push({ type: "text", text: "DOCUMENTOS DE QUEM CONDUZIA (cartão de cidadão e/ou carta de condução):" }, ...blocks(input.condutor));
  }
  content.push({ type: "text", text: "Extrai os dados para o formulário." });

  let response;
  try {
    response = await client.beta.messages.parse({
      model: MODEL,
      max_tokens: 16000,
      // Em caso de recusa pelos filtros de segurança, a API repete o pedido noutro modelo.
      betas: ["server-side-fallback-2026-07-01"],
      fallbacks: "default",
      output_config: { effort: "low", format: betaZodOutputFormat(extractionSchema) },
      system: SYSTEM,
      messages: [{ role: "user", content }],
    });
  } catch (err) {
    if (err instanceof Anthropic.RateLimitError) throw new ExtractionError("O serviço de leitura está ocupado. Tente novamente dentro de momentos.");
    if (err instanceof Anthropic.BadRequestError) {
      console.error("[extraction] pedido inválido", err.message);
      throw new ExtractionError("Não foi possível ler estes ficheiros. Experimente fotografias mais nítidas ou um PDF.");
    }
    if (err instanceof Anthropic.APIError) {
      console.error("[extraction] erro da API", err.status, err.message);
      throw new ExtractionError("O serviço de leitura não está disponível. Pode preencher o formulário manualmente.");
    }
    throw err;
  }
  if (response.stop_reason === "refusal" || !response.parsed_output) {
    throw new ExtractionError("Não foi possível ler os documentos. Pode preencher o formulário manualmente.");
  }
  return response.parsed_output;
}
