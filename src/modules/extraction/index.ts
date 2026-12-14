import "server-only";
import { ApiError, GoogleGenAI } from "@google/genai";
import { extractionSchema, responseJsonSchema, type Extraction } from "./schema";

export type ExtractionFile = { data: Buffer; type: "application/pdf" | "image/jpeg" | "image/png" | "image/webp" };

export class ExtractionError extends Error {}

/** A leitura automática só fica disponível com a chave da API Gemini (conta paga). */
export const extractionEnabled = () => !!process.env.GEMINI_API_KEY;

const MODEL = process.env.GEMINI_MODEL || "gemini-3.8-flash";
/** Modelo de recurso quando o principal está sobrecarregado (503) ou indisponível. */
const FALLBACK_MODEL = process.env.GEMINI_FALLBACK_MODEL || "gemini-flash-latest";
const RETRYABLE = new Set([429, 500, 503, 504]);

const INSTRUCTIONS = `Extrais dados de notificações de contraordenações rodoviárias portuguesas (multas), para pré-preencher um formulário que o cliente vai rever e confirmar.
Regras:
- Copia os valores exatamente como constam do documento. Nunca inventes nem deduzas: se um valor não existir, estiver ilegível ou constar "N/A", devolve null.
- Datas no formato AAAA-MM-DD; horas HH:MM; códigos postais 0000-000; matrículas AA-00-AA.
- "Velocidade relevante" (após dedução do erro máximo admissível) corresponde a velocidade_considerada.
- No canto superior direito costumam constar o NP (n.º de processo) e o EA (n.º da entidade autuante).
- A morada do notificado é a do destinatário da carta; a da entidade é a indicada em "Remeter para".
- Em avisos, indica apenas problemas úteis ao cliente (ex.: "A segunda página está ilegível"). Lista vazia se não houver.`;

/** Lê a notificação com a API Gemini e devolve os dados validados. */
export async function extractFromNotification(files: ExtractionFile[]): Promise<Extraction> {
  const ai = new GoogleGenAI({ apiKey: process.env.GEMINI_API_KEY, httpOptions: { timeout: 90_000 } });
  const request = (model: string) =>
    ai.models.generateContent({
      model,
      contents: [
        {
          role: "user",
          parts: [
            ...files.map((f) => ({ inlineData: { mimeType: f.type, data: f.data.toString("base64") } })),
            { text: "Extrai os dados desta notificação (todas as páginas acima) para o formulário." },
          ],
        },
      ],
      config: {
        systemInstruction: INSTRUCTIONS,
        temperature: 0,
        responseMimeType: "application/json",
        responseJsonSchema: responseJsonSchema(),
      },
    });

  let text: string | undefined;
  // Tentativas: modelo principal, nova tentativa após uma pausa curta, e por fim o modelo de recurso.
  const attempts = [MODEL, MODEL, FALLBACK_MODEL];
  for (let i = 0; i < attempts.length; i++) {
    try {
      text = (await request(attempts[i])).text;
      break;
    } catch (err) {
      const last = i === attempts.length - 1;
      if (err instanceof ApiError && RETRYABLE.has(err.status) && !last) {
        console.warn(`[extraction] ${attempts[i]} indisponível (${err.status}); nova tentativa`);
        await new Promise((r) => setTimeout(r, 1500));
        continue;
      }
      if (err instanceof ApiError) {
        console.error("[extraction] erro da API Gemini", err.status, err.message);
        if (err.status === 429) throw new ExtractionError("O serviço de leitura está ocupado. Tente novamente dentro de momentos.");
        // A Google devolve 400 também para chaves inválidas: isso é um problema de configuração, não do ficheiro.
        const configProblem = /API_KEY|PERMISSION_DENIED|billing/i.test(err.message);
        if (err.status === 400 && !configProblem) throw new ExtractionError("Não foi possível ler este ficheiro. Experimente uma fotografia mais nítida ou um PDF.");
        throw new ExtractionError("O serviço de leitura não está disponível. Pode preencher o formulário manualmente.");
      }
      console.error("[extraction] falha", err);
      throw new ExtractionError("O serviço de leitura não está disponível. Pode preencher o formulário manualmente.");
    }
  }
  let json: unknown;
  try {
    json = JSON.parse(text ?? "");
  } catch {
    throw new ExtractionError("Não foi possível ler a notificação. Pode preencher o formulário manualmente.");
  }
  const parsed = extractionSchema.safeParse(json);
  if (!parsed.success) throw new ExtractionError("Não foi possível ler a notificação. Pode preencher o formulário manualmente.");
  return parsed.data;
}
