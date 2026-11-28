import { aiRateLimited, aiUnavailable } from '../../shared/errors/app-error.js';
import { criteriaSuggestionSchema, screeningResultSchema, searchInterpretationSchema } from './ai.schemas.js';

/**
 * Adaptador HTTP para um provedor compatível com Chat Completions.
 * Sem chave configurada retorna null: a API opera em modo reduzido
 * (critérios manuais, busca textual e revisão humana).
 *
 * Contrato usado pelos casos de uso (também implementado pelo fake dos testes):
 *   suggestCriteria({ title, description }) → { requirements, criteria }
 *   interpretSearch({ query })              → { keywords, filters }
 *   screen({ resumeText, criteria })        → { summary, evaluations }
 */
export function createAiProvider(config, { fetchImpl = globalThis.fetch, logger = console } = {}) {
  if (!config?.apiKey) return null;

  async function completeJson(system, user, schema, operation) {
    const started = Date.now();
    let res;
    try {
      res = await fetchImpl(config.url, {
        method: 'POST',
        headers: { 'content-type': 'application/json', authorization: `Bearer ${config.apiKey}` },
        body: JSON.stringify({
          model: config.model,
          temperature: 0,
          response_format: { type: 'json_object' },
          messages: [
            { role: 'system', content: system },
            { role: 'user', content: user },
          ],
        }),
        signal: AbortSignal.timeout(config.timeoutMs),
      });
    } catch {
      throw aiUnavailable();
    }
    if (res.status === 429) throw aiRateLimited();
    if (!res.ok) throw aiUnavailable();

    let parsed;
    try {
      const body = await res.json();
      parsed = JSON.parse(body?.choices?.[0]?.message?.content ?? '');
    } catch {
      throw aiUnavailable('A IA retornou uma resposta malformada.');
    }
    const result = schema.safeParse(parsed);
    if (!result.success) throw aiUnavailable('A IA retornou uma resposta fora do formato esperado.');
    // Registro técnico de consumo, sem prompt nem dados pessoais.
    logger.info?.(`[ia] ${operation} ok em ${Date.now() - started}ms`);
    return result.data;
  }

  const limit = (s) => String(s ?? '').slice(0, config.maxInputChars);

  return {
    suggestCriteria({ title, description }) {
      return completeJson(
        'Você estrutura vagas de emprego. Responda somente JSON no formato ' +
          '{"requirements":{"skills":[string],"requirements":[string]},' +
          '"criteria":[{"name":string,"details":string,"criterionType":"REQUIRED"|"DESIRABLE","weight":number 0<w<=10}]}. ' +
          'Use apenas competências profissionais pertinentes; nunca idade, gênero, origem, estado civil ou outros atributos protegidos.',
        `Título: ${limit(title)}\n\nDescrição:\n${limit(description)}`,
        criteriaSuggestionSchema,
        'suggestCriteria',
      );
    },

    interpretSearch({ query }) {
      return completeJson(
        'Você interpreta buscas de vagas. Responda somente JSON no formato ' +
          '{"keywords":[string],"filters":{"seniority":"INTERN"|"JUNIOR"|"MID"|"SENIOR"|"LEAD"|null,' +
          '"workMode":"ONSITE"|"HYBRID"|"REMOTE"|null,"location":string|null,"professionalArea":string|null}}. ' +
          'Inclua sinônimos úteis em keywords.',
        limit(query).slice(0, 500),
        searchInterpretationSchema,
        'interpretSearch',
      );
    },

    screen({ resumeText, criteria }) {
      const list = criteria
        .map((c) => `- id=${c.id} | ${c.criterionType} | ${c.name}${c.details ? ` — ${c.details}` : ''}`)
        .join('\n');
      return completeJson(
        'Você compara um currículo (já sem identificadores) com critérios de uma vaga. ' +
          'Avalie cada critério de forma independente e responda somente JSON no formato ' +
          '{"summary":string,"evaluations":[{"criterionId":string,"result":"MET"|"NOT_MET"|"INSUFFICIENT_EVIDENCE",' +
          '"evidence":string|null,"rationale":string,"confidence":number 0..1,"uncertaintyNote":string|null}]}. ' +
          'Use MET somente com evidência textual copiada do currículo. Na dúvida, use INSUFFICIENT_EVIDENCE. ' +
          'Você não decide contratação nem status.',
        `Critérios:\n${list}\n\nCurrículo:\n${limit(resumeText)}`,
        screeningResultSchema,
        'screen',
      );
    },
  };
}
