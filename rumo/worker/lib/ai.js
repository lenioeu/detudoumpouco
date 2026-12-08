import Anthropic from '@anthropic-ai/sdk';
import { betaZodOutputFormat } from '@anthropic-ai/sdk/helpers/beta/zod';
import { z } from 'zod';
import { ApiError } from './http.js';

// IA chamada só pelo Worker (chave em secret: `wrangler secret put ANTHROPIC_API_KEY`).
// Em desenvolvimento, AI_MOCK=1 em .dev.vars devolve respostas fixas sem chamar a API.

const MODEL = 'claude-opus-5-5';

const SYSTEM = `Você ajuda um candidato a concurso público brasileiro a estudar a partir do material dele.
Responda sempre em português do Brasil, com linguagem técnica correta e sem enrolação.
Baseie-se no trecho fornecido. Quando precisar de conhecimento geral para explicar, seja conservador e não invente números de artigos, prazos ou jurisprudência.`;

const FlashcardSchema = z.object({
  front: z.string().describe('Pergunta objetiva que exige lembrar a ideia central do trecho'),
  back: z.string().describe('Resposta curta e precisa, fiel ao trecho'),
});

const InsightSchema = z.object({
  insight: z.string().describe('Explicação de até 80 palavras'),
});

const QuestionsSchema = z.object({
  questions: z.array(
    z.object({
      statement: z.string().describe('Enunciado da questão, sem as alternativas'),
      options: z.array(z.string()).describe('Alternativas, sem a letra na frente'),
      answer: z.number().int().describe('Índice (a partir de 0) da alternativa correta'),
      explanation: z.string().describe('Por que a correta está certa e onde está a pegadinha das erradas'),
      negative_command: z.boolean().describe('true se o comando pede a alternativa INCORRETA/EXCETO'),
    })
  ),
});

function client(env) {
  if (!env.ANTHROPIC_API_KEY) throw new ApiError(503, 'IA não configurada: defina o secret ANTHROPIC_API_KEY no Worker');
  return new Anthropic({ apiKey: env.ANTHROPIC_API_KEY });
}

const context = ({ quote, subject, board }) =>
  `${subject ? `<assunto>${subject}</assunto>\n` : ''}${board ? `<banca>${board}</banca>\n` : ''}<trecho>\n${quote}\n</trecho>`;

async function ask(env, schema, instructions, input, { effort = 'low', maxTokens = 4000 } = {}) {
  let res;
  try {
    res = await client(env).beta.messages.parse({
      model: MODEL,
      max_tokens: maxTokens,
      // tarefas curtas usam esforço baixo para responder rápido; questões pedem um pouco mais
      output_config: { effort, format: betaZodOutputFormat(schema) },
      // se o classificador de segurança recusar, o servidor tenta o modelo recomendado
      betas: ['server-side-fallback-2026-07-01'],
      fallbacks: 'default',
      system: SYSTEM,
      messages: [{ role: 'user', content: `${context(input)}\n\n${instructions}` }],
    });
  } catch (err) {
    if (err instanceof ApiError) throw err;
    if (err instanceof Anthropic.RateLimitError) throw new ApiError(429, 'IA ocupada agora; tente de novo em instantes');
    if (err instanceof Anthropic.AuthenticationError) throw new ApiError(503, 'chave da IA inválida');
    if (err instanceof Anthropic.APIError) {
      console.error('anthropic', err.status, err.message);
      throw new ApiError(502, 'a IA não respondeu; tente de novo');
    }
    throw err;
  }
  if (res.stop_reason === 'refusal') throw new ApiError(422, 'a IA não pôde responder sobre este trecho');
  if (!res.parsed_output) throw new ApiError(502, 'resposta da IA em formato inesperado');
  return res.parsed_output;
}

export async function flashcardFromText(env, input) {
  if (env.AI_MOCK === '1') {
    return { front: `O que diz o trecho sobre ${input.subject || 'o assunto'}?`, back: input.quote.slice(0, 160) };
  }
  const out = await ask(
    env,
    FlashcardSchema,
    `Crie um flashcard para revisão espaçada a partir do trecho.
- Frente: uma pergunta objetiva que obrigue a lembrar a ideia central (conceito, requisito, prazo, exceção). Não copie o trecho inteiro na pergunta.
- Verso: a resposta em até 40 palavras, fiel ao trecho, sem acrescentar o que o trecho não sustenta.`,
    input
  );
  return { front: out.front.trim(), back: out.back.trim() };
}

export async function insightFromText(env, input) {
  if (env.AI_MOCK === '1') {
    return `Insight simulado (AI_MOCK): o trecho trata de ${input.subject || 'um ponto do edital'}. Em prova, atenção às exceções e palavras como "salvo" e "vedado".`;
  }
  const out = await ask(
    env,
    InsightSchema,
    `Explique o trecho em até 80 palavras para quem está estudando para prova: o que ele quer dizer, por que costuma ser cobrado e, se houver, a pegadinha mais comum.`,
    input
  );
  return out.insight.trim();
}

// Questões de múltipla escolha a partir de páginas do PDF. Descarta itens malformados.
export async function questionsFromText(env, input, count = 3) {
  if (env.AI_MOCK === '1') {
    const words = input.quote.replace(/\s+/g, ' ').trim().split(' ');
    return Array.from({ length: count }, (_, i) => ({
      statement: `(Simulada ${i + 1}) Segundo o trecho, assinale a alternativa correta sobre ${input.subject || 'o tema'}.`,
      options: [
        words.slice(i * 6, i * 6 + 8).join(' ') || 'Afirmação fiel ao trecho.',
        'Afirmação que contradiz o trecho.',
        'Afirmação com exceção inventada.',
        'Afirmação com prazo trocado.',
        'Nenhuma das anteriores.',
      ],
      answer: 0,
      explanation: 'Resposta simulada (AI_MOCK): a alternativa A reproduz o trecho.',
      negative_command: false,
    }));
  }
  const out = await ask(
    env,
    QuestionsSchema,
    `Elabore ${count} questões de múltipla escolha sobre o trecho, no estilo ${input.board ? `da banca ${input.board}` : 'das bancas de concurso brasileiras'}.
- Cada questão com 5 alternativas (A a E) e exatamente uma correta, cobrando o que o trecho sustenta.
- Alternativas erradas plausíveis: troca de prazo, exceção virando regra, competência trocada, palavra absoluta ("sempre", "nunca").
- Varie o comando; use comando negativo ("incorreta", "exceto") em no máximo uma questão.
- Explicação em até 60 palavras, apontando o ponto do trecho que resolve a questão.
- Não cite número de artigo, súmula ou prazo que não esteja no trecho.`,
    input,
    { effort: 'medium', maxTokens: 12000 }
  );
  return out.questions
    .map((q) => ({
      statement: q.statement.trim(),
      options: q.options.map((o) => o.trim().replace(/^[A-Ea-e][).:-]\s+/, '')).filter(Boolean),
      answer: q.answer,
      explanation: q.explanation.trim(),
      negative_command: !!q.negative_command,
    }))
    .filter((q) => q.statement && q.options.length >= 2 && q.options.length <= 6 && q.answer >= 0 && q.answer < q.options.length);
}
