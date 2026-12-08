# SPEC — App de estudo guiado para concurso (nome provisório: Rumo)

Especificação do MVP para construção. Fonte completa das decisões de produto: roteiro "Roteiro da ferramenta de estudo guiado para concurso" (Claude Doc). Referência visual: canvas "Prévia das telas do app de estudo" (8 telas desktop).

## 1. Produto em uma frase

Um orientador de estudos para concurso: o aluno organiza cada concurso numa pasta, informa quanto tempo tem no dia, aperta Começar e a ferramenta conduz a sessão (revisão → teoria no PDF dele → lei seca → questões → correção), cronometra tudo e transforma erros e destaques em revisão espaçada.

Princípio: o aluno só escolhe a pasta do dia e executa; o planejamento é da ferramenta.

## 2. Escopo do MVP (uso próprio, 1 usuário)

### Entra
1. **Painel** com pastas, horas da semana, revisões pendentes, check-in de tempo do dia e botão Começar.
2. **Pastas** criadas manualmente (sem catálogo): nome, banca, data da prova, lista de matérias/assuntos com peso.
3. **Fila de materiais** por pasta (ordem definida pelo usuário), cada material com tempo estimado.
4. **Sessão guiada em modo foco** com cronômetro por etapa e por bloco, pausa e "Terminei antes".
5. **Leitor de PDF** (PDF.js) com seleção de texto e quatro ações: Destacar, Flashcard, Anotação, Insight da IA.
6. **Questões**: cadastro manual ou geradas pela IA a partir do PDF; resposta, correção e motivo do erro.
7. **Caderno de erros e revisão espaçada** (1, 7 e 30 dias) para erros e flashcards.
8. **Fim da sessão**: linha do tempo, foco líquido, acerto por assunto, o que foi agendado.
9. **Reequilíbrio semanal** simples (botão + automático no domingo), com prévia do que muda.

### Fica para depois
Catálogo de concursos mantido pelo desenvolvedor, "meu edital não está aqui" com leitura de edital por IA, raio-X estatístico da banca, importação de provas antigas, login de vários usuários, cobrança, painel de administração, discursivas/peças, OCR de PDF escaneado.

## 3. Stack

- **Frontend:** Vite + JavaScript (vanilla ou Preact), PWA, hospedado no Cloudflare Pages. Foco em desktop; responsivo no celular.
- **PDF:** PDF.js (`pdfjs-dist`) com camada de texto para seleção; destaques desenhados por cima, guardando página + retângulos normalizados.
- **API:** Cloudflare Workers (Hono).
- **Banco:** Cloudflare D1 (`schema.sql` neste pacote).
- **Arquivos:** Cloudflare R2 para os PDFs.
- **IA:** API da Anthropic, chamada só pelo Worker (chave em secret do Worker, nunca no front).
- **Acesso no MVP:** Cloudflare Access protegendo o app (sem tela de login própria).

## 4. Fluxo da sessão (o coração do produto)

1. **Check-in:** "Quanto tempo você tem hoje?" — valor da rotina pré-marcado; opções 30 min, 1h, 2h, 4h30, outro.
2. **Escolha da pasta:** uma pasta sugerida com o motivo (prova mais próxima, revisões vencidas, matéria abaixo da meta); o usuário confirma ou troca.
3. **Montagem automática da sessão** a partir do tempo informado:
   - até 45 min: só revisões vencidas + bloco curto de questões;
   - tempo normal: blocos de 50 min com pausa de 10 — revisão (10) → teoria (≈25, conforme estimativa do material) → lei seca (≈15) → pausa → questões → correção;
   - tempo sobrando: puxa o próximo material da fila.
4. **Modo foco:** barra superior escura com etapas, cronômetro grande da etapa, pausa/retomar. Cronômetro é guia, não trava: o que manda é o tempo do bloco.
5. **Teoria no PDF:** abre na página do material do dia. Seleção de texto → barra com Destacar / Flashcard / Anotação / Insight da IA. Painel lateral "Neste PDF" lista tudo o que foi criado, filtrável por tipo.
6. **Terminei antes:** registra o tempo real e oferece o saldo. Padrão: **Consolidar** (virar em flashcards os destaques ainda sem cartão). Alternativas: adiantar a próxima etapa; com saldo ≥ 20 min, puxar o próximo da fila. Se terminou em menos da metade do estimado: 3 questões rápidas do trecho.
7. **Tempo acabou e o material não:** alarme com "+10 min" ou "Parar aqui"; ao parar, salva a página, o material volta ao topo da fila e a próxima sessão abre ali.
8. **Questões:** cronômetro do bloco + cronômetro da questão (com média do usuário). Ao errar, escolher o motivo: não sabia / confundi / falta de atenção. O erro vai ao caderno.
9. **Fim da sessão:** linha do tempo das etapas, foco líquido (tempo de etapa sem pausas ÷ tempo total), acerto por assunto, revisões agendadas, próxima sessão sugerida.

Todo tempo cronometrado vira registro (`time_entries`) e alimenta: horas da semana, feito/meta do ciclo, recalibração das estimativas e reequilíbrio.

## 5. Regras de negócio

### Revisão espaçada
- Erro ou flashcard novo → revisões em D+1, D+7, D+30.
- Acertou na revisão → segue o próximo intervalo; errou → volta para D+1.

### Recalibração de tempo
- `fator_ritmo` do usuário = média móvel (últimos 10 materiais) de tempo_real ÷ tempo_estimado.
- Estimativa exibida = tempo_estimado_base × fator_ritmo.

### Reequilíbrio semanal (pasta)
- Roda no domingo ou por botão; mostra a prévia antes de aplicar ("Administrativo 3h → 3h50: acerto 52%, peso 20%").
- Prioridade por matéria:
  `peso_edital × (1 − acerto) + déficit_de_horas_normalizado`
  (incidência da banca entra quando existir raio-X; no MVP, vale 1).
- Regras de equilíbrio:
  - nenhuma matéria da pasta fica mais de 7 dias sem aparecer;
  - no máximo 2 materiais novos por dia;
  - uma matéria muda no máximo 30% das horas por rodada;
  - assunto com acerto > 85% em 3 blocos seguidos sai da fila e só volta em revisão.

### Sugestão de pasta no Começar
Ordem: revisões vencidas na pasta → menor número de dias até a prova → maior déficit de horas na semana.

### Progresso compartilhado (preparar o modelo desde já)
Progresso e erros ficam por **assunto, no nível do usuário**, não dentro da pasta. Cada pasta só aplica os próprios pesos. No MVP há uma tabela `subjects` global ao usuário e `folder_subjects` ligando pasta × assunto com peso.

## 6. IA (Worker → API da Anthropic)

| Uso | Entrada | Saída |
| --- | --- | --- |
| Flashcard do trecho | texto selecionado + matéria/assunto | `{frente, verso}` curtos; usuário edita antes de salvar |
| Insight do trecho | texto selecionado + assunto | explicação curta (≤ 80 palavras), marcada como IA |
| Questões do PDF | trecho/páginas + banca | 3–5 questões de múltipla escolha com gabarito e explicação |
| Mapear PDF → assuntos | sumário/primeiras páginas + lista de assuntos da pasta | intervalos de páginas por assunto (usuário confere) |

Toda saída da IA é editável e marcada com `source = 'ai'`.

## 7. Telas (ver canvas)

1. Painel — 2. Sessão: teoria no PDF — 3. Sessão: questões — 4. Fim da sessão — 5. Pasta: cronograma e reequilíbrio — 6. Nova pasta — 7. Caderno de erros — 8. Raio-X (fora do MVP; só referência).

UI: Inter (texto) + Space Grotesk (títulos/números); fundo #F3F4F6, superfícies brancas, primária #1F4FD8, alerta/urgência #EA580C/#9A3412, modo foco com barra #111827. Alvos de clique ≥ 44px, contraste AA, controles reais (`button`, `label`, `input`).

## 8. Ordem de construção

1. **Base:** repositório, Vite + PWA, Worker com Hono, D1 com `schema.sql`, R2, deploy no Pages, Cloudflare Access.
2. **Pastas e fila:** CRUD de pasta, assuntos com peso, materiais com tempo estimado e ordem da fila.
3. **Leitor de PDF:** upload para R2, PDF.js, seleção, destaques e anotações persistidos (página + retângulos).
4. **Sessão guiada:** check-in de tempo, montagem da sessão, modo foco, cronômetro com `time_entries`, Terminei antes, Parar aqui.
5. **Flashcards e revisão:** criação a partir da seleção (com IA), fila de revisão 1/7/30.
6. **Questões e caderno de erros:** cadastro/geração, resposta, motivo do erro, caderno com filtros.
7. **Fim da sessão e painel:** métricas (horas, foco líquido, acerto), semana, sugestão de pasta.
8. **Reequilíbrio semanal** com prévia e regras de equilíbrio.
9. **Uso real por 30 dias** antes de qualquer item de "fica para depois".

## 9. Critérios de pronto do MVP

- Consigo sentar, informar 2h, clicar Começar e estudar 2 blocos sem sair do app.
- Cada trecho que seleciono no PDF vira destaque, flashcard ou anotação em até 2 cliques, e volta ao trecho com 1 clique.
- O cronômetro registra cada etapa; o painel mostra as horas reais da semana.
- Erros e flashcards aparecem para revisão nos dias certos.
- O reequilíbrio mostra o que muda e por quê antes de aplicar.
