# Revisão de ameaças — aplicação e infraestrutura (T-7.4)

**Atualizado em:** 01/12/2026. **Base anterior:** 23/11/2026 (hardening/privilégios) e 15/11/2026 (`91bf70b`).
**Status:** critério 2379 concluído com riscos residuais documentados/aceitos pelo operador; **T-4.6 resolvido** (migration aplicada em produção, código implementado no repositório; deploy do código pendente).

## 1. Escopo e método

- Revisão estática do código no `main` (`799a61a` + alterações locais desta etapa).
- Gate estático de privilégios SQL: `tests/unit/seguranca-privilegios.test.ts` (portado de `a894456`), executado com `npx vitest@5.0.5 run tests/unit/seguranca-privilegios.test.ts` em 23/11/2026: **2/2 aprovados**.
- Verificação **read-only** autorizada no banco de produção Neon (PostgreSQL 18.7, `neondb`, host `ep-curly-silence-bb4zmqdd...neon.tech`) via sessão `BEGIN READ ONLY`. Nenhuma escrita, migration, alteração de role/grant, criação/remoção de objeto ou mudança de configuração foi realizada.
- Inspeção de presença de variáveis de configuração S3/keyring no ambiente de produção (somente presença/forma; valores secretos não registrados).

## 2. Evidências verificadas

### 2.1 Banco / privilégios (verificação autorizada read-only, 23/11/2026)

| Verificação | Resultado | Avaliação |
|---|---|---|
| Grants a `PUBLIC` em tabelas `public` | 0 | OK |
| Funções em `public` executáveis por `PUBLIC` | **413 → 212** em 23/11/2026 (201 revogadas em transação; 212 restantes pertencem a `cloud_admin`, extensões/infra Neon; operador executou SQL no Neon SQL Editor e obteve `restantes: 212`, `ROLLBACK`; 0 `SECURITY DEFINER`) | **Residual aceito pelo operador (23/11/2026)**: superfície da app reduzida; revogação restante exige papel Neon com permissão sobre `cloud_admin`/suporte, excluída do escopo atual por decisão do operador |
| Role de conexão da aplicação | Runtime migrado para `am_app_runtime` em 23/11/2026 (`NOSUPERUSER NOCREATEDB NOCREATEROLE NOREPLICATION NOBYPASSRLS`, grants mínimos em schema/tabelas/sequências/funções). `DATABASE_URL` e `DATABASE_URL_UNPOOLED` atualizadas no Vercel; redeploy produção `Ready`; smoke `GET /login` = 200. `neondb_owner` permanece como role owner/admin para migrations/operação, não como runtime. | **Mitigado** para runtime; segregação owner/admin x runtime documentada |
| Ownership de tabelas `public` | 131/131 pertencem a `neondb_owner` | Coerente com role owner, mas reforça excesso de privilégio |
| RLS em tabelas `public` | 0 tabelas com RLS/force RLS | Isolamento depende da aplicação; fora de escopo atual por decisão do operador em 23/11/2026 |
| Default privileges `public` | Entradas para `cloud_admin`/`neon_superuser` (Neon) | Sem evidência de default privilege mínimo para role de app separada |
| Migrations com `REVOKE` | 46/76 | Bom sinal histórico parcial |
| Migrations após corte `20261115000000` | 0 | Gate 2 passa vacuamente hoje; não prova privilégio efetivo |

**Conclusão DB:** o runtime de produção foi migrado para `am_app_runtime` com privilégios mínimos e sem `BYPASSRLS/superuser/createdb/createrole/replication`. Grants PUBLIC em tabelas = 0; 201 funções da app revogadas de PUBLIC (212 remanescentes de `cloud_admin`/extensões, sem permissão pela role atual; fora de escopo por decisão do operador em 23/11/2026). Risco residual: `neondb_owner` permanece owner/admin (necessário para migrations). Ausência de RLS fora de escopo atual por decisão do operador em 23/11/2026.

### 2.2 Storage / anexos / chaves (código + presença de configuração)

| Verificação | Evidência | Avaliação |
|---|---|---|
| S3 bloqueia sinais públicos | `src/shared/storage/s3.ts`: rejeita ACL pública, exige `PublicAccessBlock` e `PolicyStatus.IsPublic !== false` em produção; SSE `AES256` no PUT em produção; prefixo `privado/<clinica>/<anexo>`; sem presigned URL | OK no código |
| Download/anexo revalida autorização | `src/shared/storage/anexos.ts`: nega antes de stream; revalida antes/depois de I/O; download `private, no-store`, `nosniff`, `CSP sandbox` | OK no código |
| Keyrings clínicos/MFA/relatórios | `src/shared/crypto/campos.ts`, cofre MFA, envs `CLINICAL_KEYRING`/`RELATORIOS_KEYRING` configurados no env de produção; cofre MFA lê `MFA_KEYRING` (`src/modules/identidade/infrastructure/mfa/configuracao.ts`) — presença não confirmada nesta inspeção por nome | **Achado médio**: confirmar presença/uso do cofre MFA e segregação operacional |
| Verificação IAM/KMS/secret store no provedor | Não executada (sem acesso ao IAM/KMS/Vault/provider nesta etapa) | **Pendente autorizado** |

### 2.3 Autenticação, cache e abuso

| Verificação | Evidência | Avaliação |
|---|---|---|
| Cache de respostas sensíveis | `src/shared/auth/http.ts`, `mutacao.ts`, `next.config.ts` com `private, no-store` em rotas sensíveis | OK |
| MFA/login | gate de login fail-closed quando estrutura MFA indisponível; recuperação com token hash, rate limit, consumo/revogação em transação | OK no código; aprovação operacional de MFA em produção permanece matéria de rollout |
| CSRF | double-submit em mutações autenticadas | OK no código |
| Rate limit/auth | `src/shared/auth/limites.ts`, quotas de relatórios/fila | OK no código |

## 3. Achados abertos (bloqueiam ou exigem decisão)

1. **Role owner/admin permanece privilegiada (médio, residual controlado).** `neondb_owner` continua owner/admin para migrations/operação; runtime usa `am_app_runtime` mínimo. Manter segregação operacional: não usar owner no runtime.
2. **212 funções públicas executáveis por PUBLIC remanescentes (médio, legado/infra) — fora de escopo por decisão do operador (23/11/2026).** 201 funções da app foram revogadas em 23/11/2026; 212 restantes pertencem a `cloud_admin` (extensões/infra Neon). Operador executou `/home/lucws/Downloads/revoke-cloud-funcs-T7.4.sql` no Neon SQL Editor: `restantes: 212`, `ROLLBACK`. Nenhuma é `SECURITY DEFINER`. Revogação exigiria papel Neon com permissão sobre `cloud_admin`/suporte; excluída do escopo atual por decisão do operador.
3. **T-4.6 — trilha de tentativas clínicas negadas (resolvido em 01/12/2026).** Migration `20261115000100_auditoria_negativa_clinica` aplicada em produção: `EventoAuditoria.registroId` anulável, `acaoTentada`, `acao` aceita `negar`, constraints e índice parcial `EventoAuditoria_negacao_idx`. Código no repositório: `registrarNegativaClinica` grava fora da transação abortada via cliente base; `autorizar` e pontos clínicos sensíveis (`psicologia`, `avaliacoes`, `prontuarios`, `storage/anexos`, `crypto/operacoes`) registram negativa sem texto/payload/indicação de existência de NotaPrivada. `prisma generate` e `tsc --noEmit` OK. **Pendente:** deploy do código em produção.
4. **Verificação IAM/KMS/secret store/bucket no provedor — fora de escopo por decisão do operador (23/11/2026).** O código de S3/keyring tem controles, mas falta evidência de IAM least-privilege, KMS/CMK policy, segregação de segredo e rotação em provedor. Excluído do escopo atual por decisão do operador.
5. **Cofre MFA `MFA_KEYRING` não confirmado na inspeção (médio, confirmar).** O código lê `MFA_KEYRING` (não `AM_MFA_KEYRING`); a inspeção read-only não confirmou sua presença por nome. Confirmar intenção/uso no ambiente autorizado.

## 4. O que mudou

### 01/12/2026 — T-4.6 (trilha de negativas clínicas)

- Migration `prisma/migrations/20261115000100_auditoria_negativa_clinica/migration.sql` aplicada em produção (DDL executado como owner no Neon SQL Editor; registro marcado aplicado em `_prisma_migrations`).
- `EventoAuditoria`: `registroId` anulável, nova coluna `acaoTentada`, `acao` aceita `negar`, constraints `EventoAuditoria_acao_check`, `EventoAuditoria_acaoTentada_check`, `EventoAuditoria_negacao_check`, índice parcial `EventoAuditoria_negacao_idx`.
- Código: `src/shared/audit/eventos.ts` (`registrarNegativaClinica`/`negarAcessoClinico`, escrita fora da tx abortada); hook em `src/shared/auth/policies/servidor.ts`; patches em `src/modules/prontuario/application/{psicologia,avaliacoes,prontuarios}.ts`, `src/shared/storage/anexos.ts`, `src/shared/crypto/operacoes.ts`.
- Validação: `prisma generate` OK; `tsc --noEmit` OK. Nenhum endpoint, worker, trigger ou regra de negócio alterado. **Deploy do código em produção pendente**.

### 23/11/2026 — hardening/privilégios

- Portado `tests/unit/seguranca-privilegios.test.ts` (de `a894456`) para o `main`; gate executado: 2/2.
- Verificação read-only autorizada no Neon produção e hardening parcial autorizado: `REVOKE EXECUTE ... FROM PUBLIC` aplicado em 201 funções `public` da app (transação commitada, verificada; 413→212 executáveis por PUBLIC; 212 restantes são `cloud_admin`/extensões). Operador tentou revogar as 212 restantes no Neon SQL Editor: `restantes: 212`, `ROLLBACK`.
- Portada e atualizada esta revisão de ameaças com evidência.
- Nenhum endpoint, worker, migration, trigger, regra de negócio, bucket ou chave de aplicação foi alterado. A mudança de grants foi DDL operacional autorizada pelo operador.

## 5. Critério 2379 — decisão

**Concluído com riscos residuais documentados.** Runtime de produção usa `am_app_runtime` (least-privilege, sem bypassrls/superuser/createdb/createrole/replication), com grants mínimos e default privileges; 201 funções da app revogadas de PUBLIC. T-4.6 resolvido no repositório e migration aplicada em produção (deploy do código pendente). O residual das 212 funções `cloud_admin`/extensões PUBLIC foi **aceito/excluído do escopo atual pelo operador em 23/11/2026** (revogação exige permissão Neon/cloud_admin). RLS desativado e verificação IAM/KMS/secret store/bucket no provedor excluídos/aceitos pelo operador em 23/11/2026. Esses residuais devem ser tratados antes da ampliação de exposição/escopo ou formalmente aceitos pela direção.
