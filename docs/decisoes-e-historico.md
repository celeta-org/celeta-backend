# Celeta — Decisões arquiteturais e histórico

Este arquivo junta as decisões que estavam espalhadas pelo escopo do produto (seção 9), pela especificação do backend (seção 2), pelo documento do banco (seção 1) e pelo PRD do frontend (seção 11), mais as que surgiram na implementação. A coluna Origem diz onde cada uma nasceu.

## Decisões

| ID | Decisão | Motivo | Origem |
| --- | --- | --- | --- |
| ADR-01 | Monólito modular em camadas: um backend, um banco, sem microsserviços | Cabe no prazo de 3 semanas e simplifica o deploy | Escopo 9, spec 3 |
| ADR-02 | Node.js LTS com Express | Mantém a stack JavaScript prevista | Spec 2 |
| ADR-03 | Zod para validar requisições, configuração e respostas da IA | Um só padrão de validação para tudo que vem de fora | Spec 2 |
| ADR-04 | MySQL 8.0.16+ (InnoDB, utf8mb4, UTC), sem migrar para Supabase ou PostgreSQL | Mantém o esquema existente e permite `CHECK` constraints | Spec 2, banco 1 |
| ADR-05 | `mysql2/promise` com SQL parametrizado, sem ORM | Consultas explícitas e sem camada extra | Spec 2 |
| ADR-06 | Nomes de tabelas, colunas e estados em inglês; estados em `VARCHAR` + `CHECK`, sem `ENUM`; datas em `DATETIME(3)` UTC | Um vocabulário técnico único; estados fáceis de evoluir | Banco 1 |
| ADR-07 | UUID v4 gerado pelo backend, guardado em `CHAR(36)` | Simples com `crypto.randomUUID()`, sem depender do banco | Spec 2, banco 1 |
| ADR-08 | Constraints compostas para posse do currículo e critério da mesma vaga | O banco impede inconsistências mesmo com bug no código | Banco 1 |
| ADR-09 | Classificação da IA, estado da triagem, status e fase em campos separados | Cada um muda por um motivo e um ator diferente | Banco 1 |
| ADR-10 | Autenticação própria com Argon2id e sessões no MySQL | Sem depender de serviço externo de autenticação | Spec 2 |
| ADR-11 | Currículos em pasta privada no servidor; o banco guarda só a chave | Sem custo de storage externo e sem URL pública | Spec 2, banco 1 |
| ADR-12 | IA por adaptador HTTP direto, sem n8n nem agentes autônomos; funciona sem chave | Poucos fluxos de IA não justificam infraestrutura extra | Escopo 9, spec 2 |
| ADR-13 | IA só sugere, com fallback manual; nunca decide nem reprova | Supervisão humana e resiliência | Escopo 9, PRD D-08 |
| ADR-14 | Busca com `FULLTEXT` do MySQL, filtros e interpretação opcional por IA | Sem banco vetorial nem embeddings no MVP | Escopo 9, spec 2 |
| ADR-15 | Anonimato por construção: respostas distintas por fase e JOIN condicionado à fase | A fase cega não depende de esconder campos na tela | PRD D-07, implementação |
| ADR-16 | Contrato único da API, em português, com estados em inglês | Um só vocabulário entre frontend, backend e documentação | PRD D-09 e D-11 |
| ADR-17 | Frontend e API na mesma origem (proxy) | Cookie de sessão sem CORS | PRD D-06 |
| ADR-18 | Deploy numa VPS com Docker Compose e proxy HTTPS; no desenvolvimento, Docker é opcional e serve só para subir o MySQL | API, banco e arquivos numa só infraestrutura; ninguém precisa instalar MySQL à mão se não quiser | Spec 2, revisado em 30/11/2026 |
| ADR-19 | `GET /arquivos/{token}` com URL assinada por HMAC | Entregar o PDF sem expor a pasta de arquivos | Implementação |
| ADR-20 | Cabeçalho `X-Requested-With` obrigatório em requisições que alteram dados | Proteção CSRF simples, sem token extra | Implementação |
| ADR-21 | Triagem disparada pelo contratante | Controle de custo da IA enquanto a Q-04 não é decidida | Implementação |
| ADR-22 | `confirmar: true` ao alterar critérios de vaga publicada | O banco exige confirmação em vaga publicada | Implementação |
| ADR-23 | `pdfjs-dist` no lugar do `pdf-parse` | O `pdf-parse` falhava de forma intermitente nos testes | Implementação |
| ADR-24 | Zod 4 no lugar do Zod 3 | Corrige a vulnerabilidade GHSA-mrhx-c7xc-m3w5 | Implementação |
| ADR-25 | Scripts carregam o `.env` sozinhos (`--env-file-if-exists`) e a API verifica o banco ao subir, com mensagens claras | Os primeiros testes da equipe falharam com erro genérico porque o `.env` não era lido | 30/11/2026 |

Ficam fora do MVP: Supabase, n8n, Redis, RabbitMQ, banco vetorial, microsserviços, storage externo, serviço de autenticação externo e ORM.

## Histórico

| Data | Versão | Mudança |
| --- | --- | --- |
| 30/11/2026 | Backend | `npm run dev` e `npm run migrate` passam a ler o `.env`; erros de configuração e de banco com mensagem clara; Docker opcional e explicado no README; documentação em `docs/` |
| 28/11/2026 | Backend | Merge do PR #3 na `main`: API do MVP, Zod 4, `package-lock.json`; CI verde com 76 testes e migration aplicada num MySQL 8 real |
| 28/11/2026 | v2.2 (API) | Contrato da API passa para português e fica igual no backend e no PRD; campos JSON em português |
| 28/11/2026 | v2.2 (banco) | Esquema v2.2: revogação de sessão, slug e filtros de vaga, origem do critério, contestação, arquivamento de currículo, texto sanitizado, justificativa e confiança por critério, `ADVANCED` exige `IDENTIFIED` |
| antes de 28/11/2026 | v2.1 / v2.0 | Esquema inicial em inglês com 9 tabelas e especificação do backend v2.0 |

## Pendências

- [ ] Q-04: decidir se a triagem passa a rodar automaticamente na candidatura.
- [ ] Q-07: definir o número máximo de currículos por candidato.
- [ ] Q-09: definir exclusão de conta e o prazo de retenção (LGPD).
- [ ] Confirmar os valores de senioridade, modalidade e momento de carreira.
- [ ] Formalizar o contrato em OpenAPI.
- [ ] Escolher a hospedagem (VPS com o `docker-compose.yml`) e configurar HTTPS e backup.
