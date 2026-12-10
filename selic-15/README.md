# SELIC-15

Ferramenta interna do **Setor de Licitações e Contratos do CREFITO-15** para organizar processos, contratos, tarefas, designações de gestores e fiscais e o PCA. Os processos oficiais continuam correndo no SEI; o SELIC-15 é para a organização do setor.

Endereço: `https://selic-15.leniogoularte.workers.dev` (protegido por login).

## O que tem

| Aba | Para que serve |
|---|---|
| Painel | Índice de Saúde do setor, alertas do dia, próximos 7 dias e atividade recente |
| Indicadores | Indicadores do setor com faixas e variação e gráficos por coluna, urgência, responsável e vigência |
| Fluxo de processos | Kanban com colunas configuráveis, arrastar para mudar de coluna, urgência por cor (baixa verde, média amarela, urgente vermelha), etiquetas e ficha completa |
| Tabela | Todos os processos em linhas, com filtros, ordenação e exportação dos processos filtrados |
| Contratos | Contratos com etiquetas próprias e filtros por estado, vigência, gestor ou fiscal, setor, etiqueta e dados a completar, e ordenação. Todo contrato pertence a um processo; o contrato aparece sozinho quando o processo entra em execução, para completar empresa e vigência |
| Linha do tempo | Vigência restante de cada contrato assinado e a janela de 120 dias para renovar |
| Calendário | Prazos de tarefas, fins de vigência, início das janelas de renovação e agenda do setor |
| Tarefas da equipe | Tarefas por responsável, com histórico de mudanças de prazo |
| Gestores e fiscais | Gráfico de processos ativos por pessoa, pizzas com o % dos contratos de cada gestor e fiscal, quem acompanha cada processo e o que está sem designação |
| Parcerias | Tabela de parceiros: credenciamentos, convênios e acordos, com vigência e contato |
| Como usar? | Ajuda do sistema: como usar cada aba, avisos e Desfazer, indicador de conexão e perguntas frequentes, com busca |
| Painel do PCA | Itens do PCA 2027 com início previsto da instrução, gráfico por mês, situação de cada item (previsto, em breve, atrasado, iniciado) e abertura do processo a partir do item |
| Configurações | Só administradores: colunas do fluxo, usuários e níveis de acesso, equipe, setores demandantes, etiquetas e parâmetros |

## Como funciona

- **Cloudflare Worker** (`src/worker.js`) serve a página e a API. A página, as imagens e a biblioteca de Excel vão embutidas no próprio Worker.
- **Cloudflare D1** (banco `selic-15`) guarda os dados. O esquema está em `schema.sql`.
- **Cloudflare Access** faz o login: só e-mails autorizados entram, com um código enviado ao próprio e-mail. O Worker confere a assinatura do login em toda requisição. Sem o Access configurado, o sistema fica **bloqueado**.
- Uma tarefa agendada fotografa os indicadores todo dia às 23h50 (horário de Brasília), usada na variação dos indicadores.

**Os dados não ficam neste repositório**, que é público. Eles estão só no banco D1.

## Exportar para Excel

O botão **Exportar tudo (Excel)**, no topo, baixa uma planilha com todas as informações do sistema, em abas:
- Processos, Contratos, Tarefas, Designações, Parcerias e Agenda;
- Equipe e Histórico (todos os registros de processos e tarefas, com data, hora e autor);
- Indicadores e uma aba "Sobre" com a data de geração.

A aba Tabela tem a sua própria exportação, que leva só os processos filtrados na tela.

## Relatório diário por e-mail (desativado)

A seção de configuração foi retirada de Configurações. O código de envio, com planilha e resumo pelo Brevo, continua no Worker (`src/relatorio.js`), mas não envia nada enquanto não for reativado.

## Níveis de acesso

| Nível | O que pode fazer |
|---|---|
| Administrador | Tudo, inclusive a aba Configurações (colunas, usuários, equipe, parâmetros) |
| Editor | Cria e altera processos, contratos, tarefas, agenda e parcerias |
| Leitor | Só consulta |

As permissões são conferidas no servidor.

**Novos usuários:** o login da Cloudflare libera o domínio institucional inteiro (e-mails terminados em `@<domínio do CREFITO>`). Quem entra pela primeira vez fica **aguardando aprovação** e não vê nenhum dado. O administrador aprova como Editor ou Leitor, ou recusa, em Configurações → Usuários e acesso. O Painel avisa quando há alguém esperando. Também dá para cadastrar o e-mail antes, já com o nível, para a pessoa entrar direto.

## Painel

- **Índice de Saúde (0 a 100)**:
  - 30% contratos com vigência em dia;
  - 30% tarefas dentro do prazo;
  - 20% pendências resolvidas;
  - 20% processos ativos com gestor e fiscal.
- **Faixas do índice**: Atenção (abaixo de 50), Em evolução (50 a 74), Bom (75 a 89), Exemplar (90 ou mais).
- **Próximos 7 dias**: prazos de tarefas, eventos da agenda e fins de vigência.
- **Atividade recente**: quem fez o quê no sistema.

## Ativar o login (Cloudflare Access)

1. No painel da Cloudflare, abra **Workers e Pages → selic-15 → Settings → Domains & Routes**.
2. Na linha **workers.dev**, clique em **Enable Cloudflare Access**. Na primeira vez, a Cloudflare pede para criar a organização Zero Trust: escolha um nome de equipe (ex.: `crefito15`) e o plano **Free**.
3. Em **Zero Trust → Access → Applications**, abra a aplicação criada para o `selic-15`. Em **Policies**, deixe a regra **Allow** com **Include → Emails** e liste os e-mails do setor.
4. Na mesma aplicação, copie o **Application Audience (AUD) Tag**. Anote também o domínio da equipe (`<nome>.cloudflareaccess.com`).
5. Preencha `ACCESS_TEAM_DOMAIN` e `ACCESS_AUD` em `wrangler.jsonc` e publique de novo (`npm run deploy`).

Situação atual: equipe `selic15`, aplicação protegendo todo o tráfego do `selic-15`, login por código no e-mail (One-time PIN). Para dar acesso a alguém, inclua o e-mail na política da aplicação, em Zero Trust → Access → Applications.

## Desenvolvimento

```bash
npm install
```

```bash
npx wrangler d1 execute selic-15 --local --file=schema.sql
```

```bash
npx wrangler dev --var DEV_SEM_LOGIN:1
```

`DEV_SEM_LOGIN` libera o acesso **só no ambiente local**. Nunca coloque essa variável na configuração publicada.

```bash
npm run deploy
```

Identidade visual conforme o manual de marca do Sistema COFFITO/CREFITOs: verdes #132717, #48AE75 e #92CFA0; tipografia Acumin Pro, com Archivo como alternativa; logo no fundo branco, na versão reduzida em tamanhos pequenos.

## Estado atual e próximos passos (atualizado em 02/12/2026)

### No ar
- Endereço: `https://selic-15.leniogoularte.workers.dev`. O Worker é publicado com `npx wrangler deploy`. Banco D1 `selic-15`, cujo ID está em `wrangler.jsonc`.
- Login: Cloudflare Access, equipe `selic15`, código por e-mail (One-time PIN). A política da aplicação libera o e-mail do administrador e deve incluir a regra "Emails ending in" com o domínio institucional. Quem entra pela primeira vez fica "aguardando aprovação" até um administrador aprovar em Configurações.
- Abas, em ordem: Painel · Fluxo de processos · Tarefas da equipe · Contratos · Linha do tempo · Calendário · Gestores e fiscais · Parcerias · Painel do PCA · Indicadores · Como usar? · Tabela · Configurações (só administradores).
- Dados: 113 processos (inclui `correios-2021`, criado para vincular o contrato antigo dos Correios), 27 contratos, todos vinculados a processo e com estado "Em execução", e 29 tarefas.

### Feito em 02/12/2026
- Busca geral no topo (botão "Buscar", Ctrl+K ou /): processos, contratos, tarefas, parcerias e agenda.
- Histórico de atividades completo em Configurações (só administradores), com filtros e exportação para Excel. Rota `/api/eventos`.
- Responsável pelo processo (só Equipe com função Servidor(a) da SELIC, Gestor(a) ou Fiscal): campo na ficha, selo no cartão, filtro no fluxo, coluna na tabela e no Excel, e gráfico "Carga de trabalho por responsável" em Indicadores.
- Descartados pelo usuário: "Minha mesa" e "Próximo passo". No lugar do próximo passo entraram as **etiquetas** configuráveis.
- **Etiquetas dos processos:** o administrador cria, renomeia, escolhe a cor (8 opções), reordena e remove em Configurações → Etiquetas (`config/etiquetas`). O Editor marca e desmarca na ficha, com um clique; cada mudança vai para o histórico do processo. Aparecem no cartão do fluxo (até 3, depois "+N"), na Tabela, no filtro "Todas as etiquetas" do fluxo e da Tabela e na busca. **Não entram nas exportações para Excel nem nos Indicadores**, por decisão do usuário. Iniciais: Aguardando setor demandante, Aguardando jurídico, Pesquisa de preços, Impugnação ou recurso e Prioridade da presidência. Remover uma etiqueta não apaga o vínculo gravado no processo, só deixa de exibi-lo, e por isso o Desfazer restaura tudo.
- **Etiquetas dos contratos:** lista separada da dos processos, em Configurações → Etiquetas de contratos (`config/etiquetasContratos`), com o mesmo funcionamento. São marcadas na ficha do contrato e aparecem só na aba Contratos (lista, filtro "Etiqueta" e busca) e na busca geral. Também ficam fora do Excel e dos Indicadores. Iniciais: Renovação, Aditivo, Reajuste ou repactuação, Notificação à contratada, Sanção e Rescisão. Como contrato não tem histórico próprio, a mudança fica no Histórico de atividades.

### PCA 2027
- Os itens ficam em `config/pca2027` (carregados da planilha "PCA_2027_datas_previstas", com início da instrução, realização prevista, valor, complexidade e notas). Os dados ficam só no D1, não neste repositório.
- O processo aberto a partir do item guarda `pcaItem` com o id do item. O item conta como iniciado quando existe processo ligado a ele. As tarefas "Iniciar processo (PCA 2027)" também guardam `pcaItem` e passam a apontar para o processo quando ele é aberto.
- A visão antiga do PCA 2026 (previsto × realizado por setor) foi substituída. O campo "Previsto no PCA" da ficha continua existindo.

### Regras e decisões já tomadas
- Todo contrato pertence a um processo, o que o servidor confere. O contrato nasce sozinho quando o processo entra numa coluna de etapa "Em execução".
- Estado do contrato: Em execução, Suspenso ou Finalizado, com "Data do estado". Prazo indeterminado é aceito. Finalizados e suspensos não geram alerta de vencimento.
- Número SEI: padrão do CREFITO-15 com 18 dígitos (`15.15XX.NNNNNN/AAAA-NN`) ou padrão federal com 17 dígitos (outros órgãos). O sistema formata ao digitar e avisa duplicidade ignorando os 2 últimos dígitos.
- Sem gamificação de pontos. Metas da equipe, linha de tendência e "Marcos" foram retirados a pedido.
- Exclusões são lógicas: o campo `deleted=1` fica no banco, e o Desfazer restaura.
- O relatório diário por e-mail (Brevo) está **desativado**, sem tela de configuração. O código continua em `src/relatorio.js`.
- Identidade visual: manual do CREFITO-15, com Acumin Pro e Archivo como alternativa. Planilhas exportadas saem em Palatino Linotype, com autor Lenio Goularte.

### Notas técnicas para quem continuar
- Página, imagens e ExcelJS vão **embutidos no Worker** (regras em `wrangler.jsonc`). O envio de arquivos estáticos pela Cloudflare falha no ambiente de nuvem do Claude Code por causa do proxy. ExcelJS existe em duas cópias: `public/vendor/exceljs.min.js`, para o navegador, e `src/vendor/exceljs.cjs`, para o Worker.
- Teste local: criar `.dev.vars` (ignorado pelo git) com `ACCESS_TEAM_DOMAIN=""`, `ACCESS_AUD=""` e `DEV_SEM_LOGIN="1"`, e rodar `npx wrangler dev`. O cabeçalho `X-Dev-Email` simula outro usuário, só nesse modo.
- O ambiente de nuvem do Claude Code não acessa `*.workers.dev`. A conferência do site publicado é feita pelo usuário, e a dos dados pela API do D1.
- Mudanças de dados em produção foram feitas pela API do D1. Toda alteração de esquema fica em `migracoes/`.

### Pendências e ideias, por prioridade sugerida
1. **Cópia de segurança automática** fora da Cloudflare. Hoje só existe o histórico do D1 e o "Exportar tudo" manual.
2. **Agrupar as abas em menus**: Início, Processos, Contratos, Equipe, Ajuda/Configurações.
3. **"Aguardando…" com data para cobrar**, **"Minha mesa"** e **andamento com 1 clique**.
4. **Migrar para conta Cloudflare do CREFITO**, deixar o repositório privado e, se quiser, trocar o endereço para `*.pages.dev`. Falta escolher o nome.
5. Valores financeiros (estimado, contratado, dotação), data de início e aditivos dos contratos.
6. Tutorial de primeiro acesso. Faltam decisões: mini-teste, perfis gestor/fiscal e combinados do setor.
7. Padronizar as exclusões de agenda, parcerias e equipe na janela "Tem certeza?".
8. Link para o SEI, pauta semanal, tarefas automáticas de renovação e instalação como aplicativo.
9. Ajustes de dados que dependem do setor:
   - marcar como Finalizado os seguros vencidos substituídos pelo emergencial;
   - marcar "prazo indeterminado" onde couber (ex.: energia elétrica);
   - decidir quais dos processos em execução sem contrato devem ter contrato;
   - completar empresa e vigência dos contratos marcados "completar dados".
