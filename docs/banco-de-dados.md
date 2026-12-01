# Celeta — Especificação do Banco de Dados

**Versão:** 2.2  
**SGBD:** MySQL 8.0.16+  
**Engine:** InnoDB  
**Charset:** utf8mb4  
**Idioma dos identificadores:** inglês  
**Convenção SQL:** `snake_case`, tabelas no plural

## 1. Objetivo e decisões

Este esquema persiste os dados necessários ao MVP da Celeta: usuários, perfis, vagas, critérios, currículos, candidaturas e avaliações assistidas por IA.

Decisões consolidadas:

- Manter MySQL; não migrar para Supabase/PostgreSQL.
- Usar inglês nos nomes de tabelas, colunas e estados, alinhado ao backend.
- Gerar UUID v4 na aplicação e armazenar como `CHAR(36)`.
- Usar `VARCHAR + CHECK` para estados controlados, sem `ENUM`.
- Usar `DATETIME(3)` em UTC.
- Usar JSON apenas para estruturas flexíveis de exibição e perfil.
- Guardar arquivos fora do banco; persistir somente uma chave privada de armazenamento.
- Usar constraints compostas para impedir que uma candidatura referencie currículo de outro candidato ou avaliação de critério de outra vaga.
- Separar classificação da IA, estado operacional da triagem, status de candidatura e fase de seleção.

O DDL de referência é a migration [`database/migrations/001_initial_schema.sql`](../database/migrations/001_initial_schema.sql) (esquema v2.2).

## 2. Convenções

| Item | Convenção |
|---|---|
| Tabelas | Plural em `snake_case`: `candidate_profiles` |
| Colunas | `snake_case`: `created_at`, `candidate_profile_id` |
| Chave primária | `id` em cada tabela |
| Chaves estrangeiras | Nome da entidade referenciada + `_id` |
| Identificadores | UUID v4, `CHAR(36)`, gerado pelo backend |
| Datas | UTC, `DATETIME(3)` |
| Exclusão | Não excluir registros de negócio fisicamente durante o fluxo normal; desativar conta ou executar processo de retenção controlado |
| Engine | InnoDB, para transações e integridade referencial |

O backend mapeia as colunas (inglês, `snake_case`) para o JSON da API (português, `camelCase`). Exemplos: `job_id` → `vagaId`, `resume_id` → `curriculoId`, `screening_status` → `statusTriagem`, `rationale` → `justificativa`, `sanitized_text` → `extratoSanitizado`. Valores de estado não são traduzidos.

## 3. Entidades e responsabilidades

| Entidade de domínio | Tabela | Responsabilidade |
|---|---|---|
| `User` | `users` | Conta, credenciais, papel e situação de acesso. |
| `AuthSession` | `auth_sessions` | Sessões autenticadas com expiração e revogação. |
| `CandidateProfile` | `candidate_profiles` | Dados profissionais e contato do candidato. |
| `EmployerProfile` | `employer_profiles` | Empresa ou contratante responsável por vagas. |
| `Job` | `jobs` | Descrição, requisitos, publicação e confirmação dos critérios. |
| `JobCriterion` | `job_criteria` | Critério individual de avaliação da vaga. |
| `Resume` | `resumes` | Metadados, localização privada e texto extraído do PDF. |
| `Application` | `applications` | Relação candidato-vaga, currículo usado, status, fase e resultado geral da triagem. |
| `ApplicationCriterionEvaluation` | `application_criterion_evaluations` | Resultado e evidência de cada critério em uma candidatura. |

`JobRequirement` não é uma tabela separada no MVP: os requisitos estruturados para exibição ficam em `jobs.requirements_json`. `Screening` é uma operação de domínio, não uma tabela independente: o resumo e o estado ficam em `applications`, e as avaliações individuais ficam em `application_criterion_evaluations`.

## 4. Relacionamentos

```mermaid
erDiagram
    users ||--o| candidate_profiles : has
    users ||--o| employer_profiles : has
    users ||--o{ auth_sessions : owns
    employer_profiles ||--o{ jobs : creates
    users o|--o{ jobs : confirms_criteria
    jobs ||--o{ job_criteria : defines
    candidate_profiles ||--o{ resumes : owns
    jobs ||--o{ applications : receives
    candidate_profiles ||--o{ applications : submits
    resumes ||--o{ applications : is_used_by
    applications ||--o{ application_criterion_evaluations : contains
    job_criteria ||--o{ application_criterion_evaluations : is_evaluated_in
```

Restrições importantes:

- `candidate_profiles.user_id` é único: no máximo um perfil de candidato por usuário.
- `employer_profiles.user_id` é único: no máximo um perfil de contratante por usuário.
- `applications(job_id, candidate_profile_id)` é único: uma candidatura por candidato e vaga.
- A FK composta de `applications(resume_id, candidate_profile_id)` garante que o currículo pertença ao candidato da candidatura.
- As FKs compostas das avaliações garantem que o critério avaliado pertença à mesma vaga da candidatura.
- O backend garante que o papel do usuário corresponda ao perfil criado e que somente o proprietário gerencie seus recursos.

## 5. Dicionário de dados

### 5.1. `users`

Conta de autenticação da aplicação.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK, UUID v4 |
| `email` | VARCHAR(255) | Obrigatório e único; normalizado para minúsculas na aplicação |
| `password_hash` | VARCHAR(255) | Hash Argon2id; nunca senha pura |
| `role` | VARCHAR(16) | `CANDIDATE` ou `EMPLOYER` |
| `is_active` | BOOLEAN | Padrão TRUE |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

### 5.2. `auth_sessions`

Sessões de login. O token original nunca é persistido.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `user_id` | CHAR(36) | FK para `users.id` |
| `token_hash` | CHAR(64) | SHA-256 do token aleatório; único |
| `expires_at` | DATETIME(3) | Expiração obrigatória |
| `last_used_at` | DATETIME(3) | Última utilização, opcional |
| `revoked_at` | DATETIME(3) | Preenchido no logout ou revogação; sessão revogada é inválida |
| `created_at` | DATETIME(3) | Criação |

A API envia o token original em cookie `HttpOnly`; o backend calcula seu hash para localizar a sessão. Logout preenche `revoked_at`; uma sessão é válida somente se `revoked_at IS NULL` e `expires_at` for futura. Sessões expiradas ou revogadas podem ser removidas por rotina de limpeza.

### 5.3. `candidate_profiles`

Perfil profissional do candidato.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `user_id` | CHAR(36) | FK e UNIQUE para `users.id` |
| `full_name` | VARCHAR(150) | Obrigatório |
| `phone` | VARCHAR(30) | Opcional |
| `professional_area` | VARCHAR(120) | Opcional |
| `skills_json` | JSON | Competências declaradas |
| `career_objectives` | TEXT | Objetivos profissionais |
| `career_stage` | VARCHAR(16) | `STUDENT`, `ENTRY_LEVEL`, `EXPERIENCED` ou `CAREER_CHANGE`; opcional |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

### 5.4. `employer_profiles`

Perfil do contratante/empresa.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `user_id` | CHAR(36) | FK e UNIQUE para `users.id` |
| `contact_name` | VARCHAR(150) | Nome do responsável; obrigatório |
| `company_name` | VARCHAR(150) | Obrigatório |
| `cnpj` | CHAR(14) | Opcional, somente dígitos, único quando informado |
| `description` | TEXT | Opcional |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

### 5.5. `jobs`

Vagas criadas pelos contratantes.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `employer_profile_id` | CHAR(36) | FK para `employer_profiles.id` |
| `slug` | VARCHAR(180) | Único; gerado pelo backend a partir do título, usado em `/vagas/[slug]` |
| `title` | VARCHAR(150) | Obrigatório |
| `description` | TEXT | Descrição original da vaga |
| `professional_area` | VARCHAR(120) | Área, para filtro |
| `seniority` | VARCHAR(12) | `INTERN`, `JUNIOR`, `MID`, `SENIOR` ou `LEAD` |
| `work_mode` | VARCHAR(12) | `ONSITE`, `HYBRID` ou `REMOTE` |
| `location` | VARCHAR(120) | Cidade/UF ou texto livre |
| `requirements_json` | JSON | Requisitos estruturados para exibição/filtros |
| `status` | VARCHAR(16) | `DRAFT`, `PUBLISHED` ou `CLOSED`; padrão `DRAFT` |
| `criteria_confirmed_at` | DATETIME(3) | Nulo até a confirmação do contratante |
| `criteria_confirmed_by_user_id` | CHAR(36) | Usuário que confirmou; nulo até confirmação |
| `published_at` | DATETIME(3) | Data de publicação |
| `closed_at` | DATETIME(3) | Data de encerramento |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

Os dois campos de confirmação devem estar preenchidos juntos ou permanecer nulos. Quando critérios forem alterados, o backend limpa ambos. O estado `PUBLISHED` exige critérios confirmados; vagas `PUBLISHED`/`CLOSED` exigem `published_at` e `CLOSED` exige `closed_at` (só vagas publicadas podem ser encerradas); a regra que verifica a existência de pelo menos um critério é aplicada no caso de uso.

### 5.6. `job_criteria`

Critérios confirmados que orientam a triagem.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `job_id` | CHAR(36) | FK para `jobs.id` |
| `name` | VARCHAR(150) | Nome legível do critério |
| `details` | TEXT | Orientação contextual para avaliação |
| `criterion_type` | VARCHAR(12) | `REQUIRED` ou `DESIRABLE` |
| `weight` | DECIMAL(5,2) | Peso maior que 0 e até 10, padrão 1.00 |
| `origin` | VARCHAR(16) | `AI_SUGGESTED`, `AI_EDITED` ou `EMPLOYER` |
| `sort_order` | SMALLINT UNSIGNED | Ordem de exibição, padrão 0 |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

`criterion_type` e `weight` não são sinônimos. O primeiro identifica obrigatoriedade; o segundo participa do cálculo do score.

### 5.7. `resumes`

Currículos cadastrados pelo candidato.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `candidate_profile_id` | CHAR(36) | FK para `candidate_profiles.id` |
| `title` | VARCHAR(100) | Nome apresentado ao candidato |
| `storage_key` | VARCHAR(500) | Chave/caminho interno privado; único |
| `file_size_bytes` | INT UNSIGNED | Tamanho do arquivo |
| `extracted_text` | LONGTEXT | Texto extraído do PDF, acessível somente pelo backend |
| `sanitized_text` | LONGTEXT | Texto sem identificadores diretos detectáveis; gerado pelo backend após a extração; usado no envio à IA e exibido ao contratante na fase `BLIND` |
| `extraction_status` | VARCHAR(12) | `PENDING`, `COMPLETED` ou `FAILED` |
| `archived_at` | DATETIME(3) | Exclusão lógica; currículo arquivado some da lista e não pode ser usado em nova candidatura |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

O arquivo PDF não fica no MySQL nem em diretório público. `storage_key` não é URL pública e não deve ser devolvido em respostas abertas da API.

### 5.8. `applications`

Candidatura do candidato a uma vaga.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `job_id` | CHAR(36) | FK para `jobs.id` |
| `candidate_profile_id` | CHAR(36) | Parte da FK composta do currículo |
| `resume_id` | CHAR(36) | Currículo usado na candidatura |
| `status` | VARCHAR(16) | `IN_REVIEW`, `ADVANCED` ou `NOT_SELECTED`; padrão `IN_REVIEW` |
| `selection_phase` | VARCHAR(12) | `BLIND` ou `IDENTIFIED`; padrão `BLIND` |
| `screening_status` | VARCHAR(12) | `PENDING`, `PROCESSING`, `COMPLETED` ou `FAILED` |
| `ai_classification` | VARCHAR(16) | `ELIGIBLE`, `NOT_ELIGIBLE` ou `REVIEW_REQUIRED`; nulo antes da análise |
| `compatibility_score` | DECIMAL(5,2) | Score de 0.00 a 100.00; pode ser nulo |
| `ai_summary` | TEXT | Resumo justificável da triagem |
| `classification_override` | VARCHAR(16) | Classificação definida pelo contratante; prevalece sobre `ai_classification` |
| `override_reason` | TEXT | Justificativa obrigatória da contestação |
| `overridden_by_user_id` / `overridden_at` | CHAR(36) / DATETIME(3) | Autor e data da contestação; os quatro campos são preenchidos juntos |
| `screening_started_at` | DATETIME(3) | Início da análise |
| `screening_completed_at` | DATETIME(3) | Conclusão da análise |
| `applied_at` | DATETIME(3) | Data da candidatura |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

Significado dos campos independentes:

- `screening_status`: estado técnico do processamento da IA.
- `ai_classification`: recomendação inicial derivada da análise.
- `status`: decisão humana sobre o andamento da candidatura.
- `selection_phase`: controla quais informações o contratante pode acessar.

`UNIQUE(job_id, candidate_profile_id)` impede duplicidade. A FK composta `(resume_id, candidate_profile_id)` garante a propriedade do currículo.

### 5.9. `application_criterion_evaluations`

Resultado individual de cada critério na triagem de uma candidatura.

| Coluna | Tipo | Regra |
|---|---|---|
| `id` | CHAR(36) | PK |
| `application_id` | CHAR(36) | FK composta para `applications` |
| `job_id` | CHAR(36) | Parte das FKs compostas de integridade |
| `criterion_id` | CHAR(36) | FK composta para `job_criteria` |
| `result` | VARCHAR(24) | `MET`, `NOT_MET` ou `INSUFFICIENT_EVIDENCE` |
| `evidence_text` | TEXT | Trecho/evidência encontrada, quando houver |
| `rationale` | TEXT | Justificativa da IA para o resultado deste critério |
| `confidence` | DECIMAL(3,2) | Confiança informada pela IA, de 0 a 1; opcional |
| `uncertainty_note` | TEXT | Motivo da incerteza, quando houver |
| `created_at` / `updated_at` | DATETIME(3) | Auditoria básica |

Ao remover um critério, suas avaliações são removidas em cascata; o backend limpa a confirmação da vaga e marca as triagens afetadas para reprocessamento.

`UNIQUE(application_id, criterion_id)` impede avaliação duplicada do mesmo critério na mesma candidatura. As FKs compostas garantem que a avaliação só relacione uma candidatura e um critério da mesma vaga.

## 6. Valores oficiais

| Campo | Valores permitidos |
|---|---|
| `users.role` | `CANDIDATE`, `EMPLOYER` |
| `jobs.status` | `DRAFT`, `PUBLISHED`, `CLOSED` |
| `job_criteria.criterion_type` | `REQUIRED`, `DESIRABLE` |
| `resumes.extraction_status` | `PENDING`, `COMPLETED`, `FAILED` |
| `applications.status` | `IN_REVIEW`, `ADVANCED`, `NOT_SELECTED` |
| `applications.selection_phase` | `BLIND`, `IDENTIFIED` |
| `applications.screening_status` | `PENDING`, `PROCESSING`, `COMPLETED`, `FAILED` |
| `applications.ai_classification` / `classification_override` | `ELIGIBLE`, `NOT_ELIGIBLE`, `REVIEW_REQUIRED` |
| `candidate_profiles.career_stage` | `STUDENT`, `ENTRY_LEVEL`, `EXPERIENCED`, `CAREER_CHANGE` |
| `jobs.seniority` | `INTERN`, `JUNIOR`, `MID`, `SENIOR`, `LEAD` |
| `jobs.work_mode` | `ONSITE`, `HYBRID`, `REMOTE` |
| `job_criteria.origin` | `AI_SUGGESTED`, `AI_EDITED`, `EMPLOYER` |
| `application_criterion_evaluations.result` | `MET`, `NOT_MET`, `INSUFFICIENT_EVIDENCE` |

Os estados armazenados no banco são técnicos. A interface traduz esses valores para português.

## 7. Regras que ficam no backend

O banco garante integridade estrutural, mas as seguintes regras precisam ser aplicadas nos casos de uso:

1. Usuário `CANDIDATE` só pode ter perfil de candidato; `EMPLOYER` só pode ter perfil de contratante.
2. Somente o contratante proprietário pode alterar vaga, critérios e candidaturas daquela vaga.
3. Publicação exige vaga válida, pelo menos um critério e confirmação pelo contratante.
4. Alterar critérios limpa a confirmação anterior.
5. Candidatura só pode ser criada para vaga `PUBLISHED` e currículo do candidato autenticado.
6. Avançar candidatura altera `status` para `ADVANCED` e `selection_phase` para `IDENTIFIED` na mesma transação (o banco rejeita `ADVANCED` com `BLIND`).
7. A API nunca retorna identidade ou arquivo de candidatura em fase `BLIND` ao contratante.
8. IA não atualiza `applications.status` nem decide contratação.
9. Falha ou falta de evidência resulta em revisão humana, nunca em reprovação automática.
10. Exclusão de registros com histórico deve ser controlada; não remover candidatos, vagas ou currículos que estejam vinculados a candidaturas em andamento.

## 8. Índices

O DDL cria índices para:

- E-mail e hash de sessão (`UNIQUE`).
- Sessões por usuário e expiração.
- Perfis por usuário (`UNIQUE`).
- Vagas por contratante e status.
- Pesquisa textual (`FULLTEXT` em `jobs.title` e `jobs.description`).
- Critérios por vaga.
- Currículos por candidato e storage key (`UNIQUE`).
- Candidaturas por vaga/status/score e por candidato/data.
- Avaliações por candidatura/critério (`UNIQUE`).

A busca semântica avançada e índices vetoriais ficam fora do MVP.

## 9. Operação e manutenção

- Configurar o MySQL em UTC.
- Gerar UUID no backend usando `crypto.randomUUID()`; não depender de `DEFAULT UUID()` no banco.
- Usar parâmetros em todas as consultas.
- Executar migrations SQL versionadas e revisar scripts antes da aplicação.
- Fazer backup recorrente do banco e do volume privado de currículos.
- Testar restauração dos backups.
- Não expor MySQL à internet; aceitar conexão somente da API e da rede interna.
- Não armazenar secrets no banco ou no repositório.

## 10. Arquivos do esquema

- [`database/migrations/001_initial_schema.sql`](../database/migrations/001_initial_schema.sql): DDL executável para MySQL 8.0.16+.
- [`especificacao-backend.md`](especificacao-backend.md): regras e contratos que consomem este esquema.
