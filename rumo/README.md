# Rumo — estudo guiado para concurso (MVP)

Especificação: [`docs/SPEC.md`](docs/SPEC.md) · schema original: [`docs/schema.sql`](docs/schema.sql).

## Stack

- **Front:** Vite + Preact (JSX), PWA (manifest + service worker), Inter / Space Grotesk.
- **API:** Cloudflare Worker com Hono, em `worker/`.
- **Banco:** D1 (`migrations/`). **Arquivos:** R2 (`FILES`).
- Front e API são publicados **no mesmo Worker** (Workers Static Assets): mesma origem,
  sem CORS e um único app no Cloudflare Access. `/api/*` vai para o Hono; o resto é o SPA.

## Rodar localmente

```bash
npm install
cp .dev.vars.example .dev.vars   # defina DEV_USER_EMAIL
npm run db:migrate:local
npm run dev                      # Vite em :5173 (proxy /api → wrangler dev em :8787)
npm test                         # testes do montador de sessões
```

Sem `ACCESS_AUD` configurado, a API usa `DEV_USER_EMAIL` como usuário. Se nenhum dos dois existir, responde 401.

### IA (sugestão de flashcard e insights)

As chamadas à IA saem do Worker (`worker/lib/ai.js`), nunca do navegador. Localmente, `AI_MOCK=1` no `.dev.vars`
devolve respostas simuladas, sem chave. Para usar a IA de verdade, ponha `ANTHROPIC_API_KEY` no `.dev.vars`
(e tire `AI_MOCK`) ou, em produção:

```bash
npx wrangler secret put ANTHROPIC_API_KEY
```

Sem a chave, os botões de IA mostram o erro e o usuário escreve o cartão à mão.

## Publicar na Cloudflare

```bash
npx wrangler login
npx wrangler d1 create rumo-db        # copie o database_id para wrangler.jsonc
npx wrangler r2 bucket create rumo-pdfs
npm run db:migrate:remote
npm run deploy
```

### Cloudflare Access (proteção do app)

1. Zero Trust → Access → Applications → *Add an application* → Self-hosted, domínio do Worker.
2. Política: *Allow* só para o seu e-mail.
3. Copie o **Application Audience (AUD) Tag** e o domínio do time (`<time>.cloudflareaccess.com`)
   para `ACCESS_AUD` e `ACCESS_TEAM_DOMAIN` em `wrangler.jsonc` e publique de novo.

A API verifica o JWT `Cf-Access-Jwt-Assertion` (assinatura, emissor e audiência), não apenas o cabeçalho de e-mail.

## API

| Método | Rota | O que faz |
| --- | --- | --- |
| GET | `/api/health` | status (sem autenticação) |
| GET/PATCH | `/api/me` | perfil, bloco padrão, dia de revisão |
| GET/PUT | `/api/me/routine` | minutos por dia da semana (`days[7]`) |
| GET/POST | `/api/folders` | lista (`?archived=1`) / cria pasta com `subjects[]` |
| GET/PATCH/DELETE | `/api/folders/:id` | detalhe com assuntos e fila / edita / arquiva |
| GET/POST | `/api/folders/:id/subjects` | assuntos da pasta / adiciona (reaproveita o assunto do usuário) |
| PATCH/DELETE | `/api/folders/:id/subjects/:sid` | muda peso / desvincula (409 se houver material) |
| GET/POST | `/api/folders/:id/materials` | fila / adiciona no fim (`est_minutes`) |
| PUT | `/api/folders/:id/queue` | reordena (`order` com todos os ids) |
| GET/PATCH/DELETE | `/api/materials/:id` | material (com tempo cronometrado, só sai da fila) |
| GET | `/api/subjects` | assuntos do usuário |
| GET/POST | `/api/documents` | lista / upload (corpo = bytes do PDF, `?title=&pages=`) |
| GET/PATCH/DELETE | `/api/documents/:id` | metadados + materiais vinculados / renomeia / apaga (R2 + marcações) |
| GET | `/api/documents/:id/file` | o PDF (do R2) |
| GET/POST | `/api/documents/:id/annotations` | marcações do PDF / cria destaque ou anotação (`page`, `rects` 0..1, `quote`, `color`) |
| PATCH/DELETE | `/api/annotations/:id` | muda cor, texto, assunto / apaga |
| GET | `/api/sessions/suggest?today=&since=` | pasta sugerida e motivo |
| GET | `/api/sessions/preview?folder_id=&minutes=` | prévia do plano |
| GET/POST | `/api/sessions/active`, `/api/sessions` | sessão em andamento / começa (`folder_id`, `available_minutes`) |
| GET | `/api/sessions/:id` | estado para o modo foco (plano, tempos por etapa, entrada aberta) |
| POST | `/api/sessions/:id/next` | próxima etapa (`ended_early`, `choice`, `material_done`, `resume_page`) |
| POST | `/api/sessions/:id/pause` · `/resume` · `/extend` · `/finish` | pausa, retoma, +10 min, encerra |
| GET | `/api/sessions/:id/summary` | linha do tempo, foco líquido, materiais, flashcards criados |
| POST | `/api/ai/flashcard` | sugestão de frente/verso a partir de um trecho (`quote`, `subject_id`) |
| POST | `/api/documents/:id/insights` | insight da IA sobre a seleção, salvo como marcação `insight` |
| GET/POST | `/api/flashcards` | lista (filtros `annotation_id`, `subject_id`, `document_id`) / cria e agenda a 1ª revisão |
| PATCH/DELETE | `/api/flashcards/:id` | edita / apaga |
| GET | `/api/reviews/due?today=&folder_id=` | revisões vencidas |
| GET | `/api/reviews/summary?today=` | vencidas, próximos 7 dias, em ciclo |
| POST | `/api/reviews/:id/answer` | `correct: true/false` → próximo intervalo (1, 7, 30 dias) ou volta amanhã |
| GET/POST | `/api/questions` | banco (filtros `folder_id`, `subject_id`, `document_id`) / cria uma ou várias (`items`) |
| PATCH/DELETE | `/api/questions/:id` | edita / apaga (com respostas e revisões) |
| GET | `/api/questions/next?subject_id=&folder_id=&session_id=&count=` | próximas a resolver (sem gabarito) e média de tempo |
| POST | `/api/questions/generate` | rascunhos da IA a partir do texto de páginas do PDF (`text`, `count`, `subject_id`, `board`) |
| POST | `/api/questions/:id/answer` | `chosen`, `seconds`, `session_id`, `review_id` → correção; erro agenda revisão em D+1 |
| PATCH | `/api/questions/answers/:id` | motivo do erro (`nao_sabia`, `confundi`, `atencao`) |
| GET | `/api/questions/answers/session/:id` | respostas da sessão (etapa Correção) |
| GET | `/api/errors?folder_id=&subject_id=` | caderno de erros: último erro, motivo, contagens e revisão |
| GET | `/api/plans/:folderId` | plano da semana em vigor, feito × planejado por matéria, rascunho pendente, assuntos dominados |
| GET | `/api/plans/:folderId/preview` | prévia do reequilíbrio: minutos por matéria, antes → depois, motivo e regras aplicadas |
| POST | `/api/plans/:folderId/apply` | recalcula e aplica (grava `week_plans`; marca assuntos dominados) |
| DELETE | `/api/plans/:folderId/draft` | descarta o rascunho automático do domingo |
| POST | `/api/plans/:folderId/subjects/:subjectId/unmaster` | devolve um assunto dominado à fila |
| GET | `/api/stats/dashboard?today=&offset=` | painel: horas da semana por dia × rotina, sequência, foco, acerto, pontos fracos, pastas, últimas sessões |

Os materiais trazem `est_display_seconds = est_seconds × pace_factor`.

## Leitor de PDF

`#/pdfs/:id?m=<material>&p=<página>&a=<marcação>` — abre o PDF na página do material (`resume_page` ou `page_start`),
numa página específica ou direto numa marcação. Selecionar texto mostra a barra **Importante / Dúvida / Cai em prova / Anotar**;
clicar numa marcação abre a edição (cor, texto, apagar). As marcações são desenhadas por cima da página em
coordenadas relativas (0..1), então acompanham qualquer zoom.

## Andamento (ordem do SPEC §8)

- [x] 1. Base: Vite + PWA, Worker Hono, D1, R2 (binding), Access (verificação de JWT). Deploy: ver acima.
- [x] 2. Pastas e fila: CRUD de pasta, assuntos com peso, materiais com estimativa e ordem.
- [x] 3. Leitor de PDF: upload ao R2 (valida assinatura `%PDF-`), PDF.js com camada de texto, destaques em 3 cores e anotações
  persistidos (página + retângulos normalizados), painel “Neste PDF” com filtros e volta ao trecho em 1 clique,
  material da fila abre o PDF na página certa. Flashcard e Insight da IA entram na barra de seleção na etapa 5.
- [x] 4. Sessão guiada: check-in com tempo da rotina e pasta sugerida (com motivo e prévia do plano), montagem automática
  (`worker/lib/planner.js`, com testes), modo foco com cronômetro de etapa/bloco/sessão, pausa, alarme ao fim da etapa,
  Terminei antes (Consolidar / adiantar / próximo da fila / 3 questões rápidas), +10 min e Parar aqui (salva a página e volta
  o material ao topo da fila), PDF embutido na etapa de teoria, fim de sessão com linha do tempo e foco líquido.
  Fator de ritmo recalibrado a cada material concluído (média dos últimos 10, a partir de 3).
- [x] 5. Flashcards e revisão: no leitor, a seleção vira flashcard (a IA sugere frente e verso, o usuário edita) ou
  insight da IA; marcações existentes também geram cartões. Revisões em D+1, D+7 e D+30 a partir da criação; erro volta
  para amanhã e reinicia o ciclo. Página Revisões, cartão no painel, etapa Revisão da sessão com o baralho da pasta e
  etapa Consolidar com "Gerar flashcard" para os destaques da sessão.
- [x] 6. Questões e caderno de erros: cadastro manual ou geração pela IA a partir de páginas do PDF (o texto é extraído
  no navegador; o usuário revisa os rascunhos). Etapa Questões com cronômetro da questão e média do usuário, correção
  imediata e motivo do erro obrigatório; etapa Correção com os erros da sessão. Erros entram na revisão espaçada
  (a questão volta para ser respondida). Caderno de erros com filtros por pasta, assunto e motivo; acerto por assunto
  no fim da sessão. Migração `0003_questions.sql`.
- [x] 7. Fim da sessão e painel: semana com horas reais por dia contra a rotina, comparação com a semana anterior,
  dias seguidos, foco líquido, tempo por matéria; acerto da semana e pontos fracos (30 dias); cartão de revisões;
  pastas com horas da semana, acerto e revisões vencidas; últimas sessões. Fim da sessão com o que foi agendado
  (por data), horas da semana e próxima sessão sugerida. Datas agrupadas no fuso do navegador (`offset`).
- [x] 8. Reequilíbrio semanal: botão na pasta e rascunho automático no domingo (cron `0 11 * * 0`, 8h em Brasília),
  sempre com prévia antes de aplicar. Prioridade = peso × (1 − acerto 30 dias) + déficit de horas da semana anterior;
  muda no máximo 30% por rodada; mínimo de 30 min por matéria; assunto com acerto > 85% em 3 blocos seguidos (3+
  questões cada) sai da fila de teoria. As sessões seguem o plano: material interrompido primeiro, depois matéria há
  7+ dias sem estudo, depois a matéria com mais horas faltando; no máximo 2 materiais novos por dia. Lógica pura em
  `worker/lib/rebalance.js` (testada). Migração `0004_rebalance.sql`.
