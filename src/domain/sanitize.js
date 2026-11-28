/**
 * Remove identificadores diretos detectáveis do texto do currículo.
 * Anonimização é parcial por natureza: pistas indiretas podem permanecer.
 */

const REPLACERS = [
  // e-mails
  [/[\p{L}\p{N}._%+-]+@[\p{L}\p{N}.-]+\.[\p{L}]{2,}/gu, '[e-mail removido]'],
  // URLs e perfis (linkedin, github, sites)
  [/\b(?:https?:\/\/|www\.)\S+/giu, '[link removido]'],
  [/\b(?:linkedin\.com|github\.com|gitlab\.com|behance\.net)\/\S+/giu, '[link removido]'],
  // CPF (000.000.000-00 ou 11 dígitos)
  [/\b\d{3}\.?\d{3}\.?\d{3}-?\d{2}\b/g, '[documento removido]'],
  // RG comum (00.000.000-0)
  [/\b\d{2}\.\d{3}\.\d{3}-?[\dxX]\b/g, '[documento removido]'],
  // CEP
  [/\b\d{5}-\d{3}\b/g, '[endereço removido]'],
  // telefones BR: (11) 91234-5678, +55 11 912345678, 11 1234-5678
  // (exige DDD para não confundir com intervalos de anos como 2020-2024)
  [/(?<!\d)(?:\+?55\s?)?\(?\d{2}\)?\s?9?\s?\d{4}[-\s]?\d{4}(?!\d)/g, '[telefone removido]'],
  // linhas de endereço
  [/^\s*(?:endereço|endereco|rua|av\.|avenida|travessa|alameda)\b.*$/gimu, '[endereço removido]'],
  // dados pessoais rotulados
  [/^\s*(?:data de nascimento|nascimento|idade|estado civil|nacionalidade|naturalidade|gênero|genero|sexo)\s*[:\-].*$/gimu, '[dado pessoal removido]'],
];

const escapeRegex = (s) => s.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');

/**
 * @param {string} text texto extraído do PDF
 * @param {{ fullName?: string|null }} known dados conhecidos do candidato para remoção
 */
export function sanitizeResumeText(text, known = {}) {
  if (typeof text !== 'string') return '';
  let out = text;

  // Primeiro os padrões (e-mail, links…), depois o nome: evita deixar restos como "@email.com".
  for (const [re, replacement] of REPLACERS) out = out.replace(re, replacement);

  const name = known.fullName?.trim();
  if (name) {
    out = out.replace(new RegExp(escapeRegex(name), 'giu'), '[nome removido]');
    // partes do nome com 3+ letras (nome, sobrenomes)
    for (const part of name.split(/\s+/).filter((p) => p.length >= 3 && !/^(da|de|do|das|dos)$/i.test(p))) {
      out = out.replace(new RegExp(`(?<![\\p{L}])${escapeRegex(part)}(?![\\p{L}])`, 'giu'), '[nome removido]');
    }
  }

  return out.replace(/[ \t]+\n/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
}
