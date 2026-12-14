# ContestaJá

Plataforma portuguesa de preparação de contestações de multas por excesso de velocidade, construída
**exclusivamente** a partir de uma biblioteca privada de minutas jurídicas validadas.

O cliente preenche um formulário → o motor seleciona a minuta adequada → o cliente paga →
o sistema preenche o DOCX, converte para PDF e entrega-o por link seguro e email.

Arquitetura, modelo de dados, motores e plano por fases: [docs/ARQUITETURA.md](docs/ARQUITETURA.md).

## Requisitos

- Node.js 22+ (testado com 24)
- PostgreSQL 14+
- LibreOffice (conversão DOCX → PDF) — `brew install --cask libreoffice` — ou um servidor Gotenberg

## Arranque local

```bash
npm install
cp .env.example .env        # preencher DATABASE_URL e gerar os segredos (openssl rand -base64 32)
npx prisma migrate dev      # cria as tabelas
npm run templates:build     # gera as minutas DOCX de TESTE em fixtures/templates
npm run db:seed             # admin inicial + categoria + 2 minutas de TESTE
npm run dev
```

- Site: http://localhost:3000
- Formulário: http://localhost:3000/contestar
- Painel: http://localhost:3000/admin (credenciais `SEED_ADMIN_EMAIL` / `SEED_ADMIN_PASSWORD` do `.env`)

Com `PAYMENT_PROVIDER=mock`, a área do processo mostra um link **[Desenvolvimento] Simular resposta do gateway**
que envia um webhook assinado, tal como um gateway real.

Sem `SMTP_URL`, os emails são gravados em `storage/outbox/*.eml`.

## Pagamentos ifthenpay

1. Pedir à ifthenpay as chaves MB KEY, MBWAY KEY e CCARD KEY (e chaves de teste para sandbox) e a BACKOFFICE KEY.
2. No `.env`: `PAYMENT_PROVIDER="ifthenpay"`, as chaves, uma `IFTHENPAY_ANTI_PHISHING_KEY` aleatória e `APP_URL` público em https.
3. Ativar os callbacks: `npm run ifthenpay:callback` (ou pedir à ifthenpay, indicando os URLs abaixo).

| Endpoint | Função |
|---|---|
| `GET /api/payments/ifthenpay/callback?key=[ANTI_PHISHING_KEY]&orderId=[ORDER_ID]&amount=[AMOUNT]&requestId=[REQUEST_ID]…` | Confirmação de pagamento (todos os métodos); valida chave anti-phishing e valor |
| `POST /api/payments/ifthenpay/notification` | Estado final MB WAY (pago/recusado/expirado), assinatura HMAC-SHA256 com a MB WAY Key |
| `GET /api/payments/ifthenpay/return` | Regresso do cliente após cartão; valida a assinatura `sk` |

Enquanto o cliente aguarda na página do processo, o estado MB WAY é também consultado ativamente.
Sandbox de cartão: 4012 0010 3714 1112 · CVC 212 · 12/27.

## Leitura automática da notificação

No início do formulário, o cliente pode carregar a multa (PDF ou fotografias, até 4 páginas). A API Gemini (Google, conta paga)
lê-a e pré-preenche o formulário. No último passo o cliente vê um aviso e tem de marcar
"Revi pessoalmente todos os dados" — o servidor recusa o pedido sem essa confirmação e regista-a na auditoria.
- Ativa-se com `GEMINI_API_KEY` (sem chave, a opção não aparece); modelo em `GEMINI_MODEL` (por omissão `gemini-3.8-flash`).
- Só a notificação é lida (nunca documentos de identificação); é processada em memória em `/api/extract` e depois anexada ao processo.
- Limites: 10 MB por ficheiro, 25 MB no total, 10 leituras por hora por IP. As fotografias são reduzidas no browser.

## Cupões e testes reais sem pagamento

- O cliente introduz o código em **"Tem um código promocional?"** na página de pagamento do processo.
- **`CONTESTATESTE`** (criado pelo seed): 100% de desconto, marcado como *teste*. Conclui o pedido sem gateway — fica
  registado um pagamento de 0 € (método "Código promocional") e o documento é gerado/entregue exatamente como num pedido pago.
- Processos concluídos com cupões de *teste* são excluídos das métricas do dashboard.
- Gestão em **Admin → Cupões**: percentagem, limite de utilizações, data de validade, ativo/inativo.
  Antes da abertura ao público: desativar `CONTESTATESTE` (ou limitar as utilizações). O seed não o volta a ativar.

## Deploy (Railway)

O serviço é construído a partir do `Dockerfile` (Next.js + LibreOffice). No arranque aplica as migrações
(`prisma migrate deploy`) e o seed idempotente. Os documentos ficam no volume montado em `/data`.

Variáveis necessárias: as do `.env.example`, com `DATABASE_URL=${{Postgres.DATABASE_URL}}`, `APP_URL` = domínio público
e `STORAGE_DIR=/data/storage`. Em ambiente de teste:
- `SITE_BASIC_AUTH="utilizador:palavra-passe"` protege todo o site (exceto webhooks de pagamento);
- `PAYMENT_PROVIDER=mock` + `ALLOW_MOCK_PAYMENTS=true` ativa o simulador de pagamentos.

Para produção real: remover `SITE_BASIC_AUTH` e `ALLOW_MOCK_PAYMENTS`, configurar `PAYMENT_PROVIDER=ifthenpay` e `SMTP_URL`,
e desativar as minutas de teste no painel.

## Scripts

| Comando | Descrição |
|---|---|
| `npm test` | Testes unitários (validadores, motor de seleção, motor de preenchimento) |
| `npm run typecheck` | Verificação TypeScript |
| `npm run build` | Build de produção |
| `npm run db:seed` | Dados iniciais de desenvolvimento |
| `npm run ifthenpay:callback` | Ativa os callbacks ifthenpay |
| `npm run retention:purge` | Política RGPD de conservação/eliminação (agendar diariamente) |

## Minutas

- Marcadores: `{{NOME_COMPLETO}}`; parágrafos condicionais aprovados: `{{#CONDICAO}}…{{/CONDICAO}}`.
- No painel (**Minutas**): carregar DOCX → mapear cada marcador a um campo da plataforma → definir condições
  de utilização → **Testar (PDF)** com dados fictícios → tornar versão corrente → registar validação jurídica → ativar.
- **Importar minuta preparada** (Minutas → Carregar nova minuta): DOCX + ficheiro de configuração `.json`
  (metadados, condições e mapeamento — mesmo formato de `npm run template:import`). A minuta fica inativa, com a v1
  corrente; se o código já existir, é criada uma nova versão (não corrente).
- As minutas reais e os respetivos `.json` ficam em `minutas-privadas/` (fora do Git — o repositório é público).
  `minutas-privadas/build_idc.py` gera `IDC-PS-01` e `IDC-PC-01` (identificação do condutor, art. 171.º CE) a partir do DOCX
  original do cliente, trocando apenas os dados por marcadores.
- Versões são imutáveis; uma versão já usada em processos não pode ter o mapeamento alterado.
- As minutas `TESTE-VEL-PS` / `TESTE-VEL-PC` são **apenas de teste** (sem fundamentos jurídicos). Desative-as
  antes de abrir o serviço ao público.

## Regras de negócio garantidas pelo código

- Nunca se usa uma minuta de pessoa singular num processo de pessoa coletiva (ou vice-versa) sem validação expressa no painel.
- Sem minuta compatível → nenhuma contestação genérica; o cliente é informado e não paga.
- Empate entre minutas → análise manual (nunca escolha arbitrária).
- O documento só é gerado após confirmação do pagamento via webhook autenticado.
- Os dados do processo são encriptados (AES-256-GCM); documentos em armazenamento privado; downloads por link assinado e temporário; acessos auditados.
