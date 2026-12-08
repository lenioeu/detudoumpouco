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
```

Sem `ACCESS_AUD` configurado, a API usa `DEV_USER_EMAIL` como usuário. Se nenhum dos dois existir, responde 401.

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

## API (etapas 1–2)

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

Os materiais trazem `est_display_seconds = est_seconds × pace_factor`.

## Andamento (ordem do SPEC §8)

- [x] 1. Base: Vite + PWA, Worker Hono, D1, R2 (binding), Access (verificação de JWT). Deploy: ver acima.
- [x] 2. Pastas e fila: CRUD de pasta, assuntos com peso, materiais com estimativa e ordem.
- [ ] 3. Leitor de PDF
- [ ] 4. Sessão guiada
- [ ] 5. Flashcards e revisão
- [ ] 6. Questões e caderno de erros
- [ ] 7. Fim da sessão e painel
- [ ] 8. Reequilíbrio semanal
