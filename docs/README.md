# Documentação do backend

| Arquivo | O que tem |
| --- | --- |
| [`../README.md`](../README.md) | Como rodar (com e sem Docker), variáveis, rotas, testes e erros comuns |
| [`especificacao-backend.md`](especificacao-backend.md) | Especificação completa: arquitetura, regras de domínio, contrato da API, segurança, plano |
| [`banco-de-dados.md`](banco-de-dados.md) | Dicionário de dados: tabelas, colunas, estados, índices e regras do banco |
| [`decisoes-e-historico.md`](decisoes-e-historico.md) | Decisões arquiteturais (ADR-01 a ADR-25), histórico de versões e pendências |

O esquema executável é [`database/migrations/001_initial_schema.sql`](../database/migrations/001_initial_schema.sql).

## Diagramas

| Diagrama | Imagem | Fonte (Mermaid) |
| --- | --- | --- |
| Entidade e relacionamento | [der.png](diagramas/der.png) | [der.mmd](diagramas/der.mmd) |
| Classes (modelo conceitual) | [classes.png](diagramas/classes.png) | [classes.mmd](diagramas/classes.mmd) |

O diagrama de classes é conceitual: o backend é organizado em módulos de funções, e os métodos correspondem às regras e rotas da API.
