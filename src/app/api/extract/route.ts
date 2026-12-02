import { NextResponse } from "next/server";
import { sniff } from "@/lib/files";
import { clientIp, rateLimit } from "@/lib/request";
import { ExtractionError, extractFromDocuments, extractionEnabled, type ExtractionFile } from "@/modules/extraction";

const MAX_FILE = 10 * 1024 * 1024;
const MAX_TOTAL = 25 * 1024 * 1024;
const LIMITS = { notificacao: 4, requerente: 2, condutor: 4 } as const;

/**
 * Leitura automática da notificação e dos documentos para pré-preencher o formulário.
 * Os ficheiros são processados em memória e não ficam guardados nesta etapa.
 */
export async function POST(req: Request) {
  if (!extractionEnabled()) return NextResponse.json({ error: "Leitura automática indisponível." }, { status: 503 });
  const ip = await clientIp();
  if (!rateLimit(`extract:${ip}`, 10, 60 * 60 * 1000)) {
    return NextResponse.json({ error: "Demasiadas leituras. Pode preencher o formulário manualmente." }, { status: 429 });
  }
  let form: FormData;
  try {
    form = await req.formData();
  } catch {
    return NextResponse.json({ error: "Pedido inválido." }, { status: 400 });
  }
  if (form.get("consent") !== "true") {
    return NextResponse.json({ error: "É necessário autorizar a leitura automática dos documentos." }, { status: 400 });
  }

  const input: Record<keyof typeof LIMITS, ExtractionFile[]> = { notificacao: [], requerente: [], condutor: [] };
  let total = 0;
  for (const key of Object.keys(LIMITS) as (keyof typeof LIMITS)[]) {
    for (const v of form.getAll(key).slice(0, LIMITS[key])) {
      if (!(v instanceof File) || v.size === 0) continue;
      if (v.size > MAX_FILE) return NextResponse.json({ error: "Cada ficheiro pode ter no máximo 10 MB." }, { status: 400 });
      total += v.size;
      const data = Buffer.from(await v.arrayBuffer());
      const type = sniff(data);
      if (!type) return NextResponse.json({ error: "Apenas são aceites PDF, JPG, PNG ou WEBP." }, { status: 400 });
      input[key].push({ data, type });
    }
  }
  if (total > MAX_TOTAL) return NextResponse.json({ error: "Os ficheiros são demasiado grandes no total (máx. 25 MB)." }, { status: 400 });
  if (input.notificacao.length === 0) return NextResponse.json({ error: "Carregue a notificação." }, { status: 400 });

  try {
    const data = await extractFromDocuments(input);
    return NextResponse.json({ data });
  } catch (err) {
    if (err instanceof ExtractionError) return NextResponse.json({ error: err.message }, { status: 422 });
    console.error("[api/extract]", err);
    return NextResponse.json({ error: "Não foi possível ler os documentos. Pode preencher o formulário manualmente." }, { status: 500 });
  }
}
