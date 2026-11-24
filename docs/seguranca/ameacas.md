# Revisão de ameaças — aplicação e infraestrutura (T-7.4)

**Atualizado em:** 23/11/2026. **Base anterior:** revisão documentada em 15/11/2026 (commit `91bf70b`, portada para o `main` em 23/11/2026).
**Status:** revisão documentada + verificação read-only autorizada em produção Neon; **pendências de privilégio mínimo e T-4.6 bloqueiam o fechamento do critério 2379**.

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
| Funções em `public` executáveis por `PUBLIC` | **413 → 212** em 23/11/2026 (201 revogadas em transação; 212 restantes pertencem a `cloud_admin`, extensões/infra Neon, sem permissão para revogar com a role atual; 0 `SECURITY DEFINER`) | **Achado alto parcialmente mitigado**: superfície da app reduzida; legado de extensões e gate permanecem pendentes |
| Role de conexão da aplicação | `neondb_owner` (login, `rolcreatedb=true`, `rolcreaterole=true`, `rolreplication=true`, `rolbypassrls=true`, `rolsuper=false`, membro de `neon_superuser`) | **Achado alto**: não é least-privilege |
| Ownership de tabelas `public` | 131/131 pertencem a `neondb_owner` | Coerente com role owner, mas reforça excesso de privilégio |
| RLS em tabelas `public` | 0 tabelas com RLS/force RLS | Isolamento depende da aplicação; aceitável só com evidência compensatória |
| Default privileges `public` | Entradas para `cloud_admin`/`neon_superuser` (Neon) | Sem evidência de default privilege mínimo para role de app separada |
| Migrations com `REVOKE` | 46/76 | Bom sinal histórico parcial |
| Migrations após corte `20261115000000` | 0 | Gate 2 passa vacuamente hoje; não prova privilégio efetivo |

**Conclusão DB:** o critério “privilégios mínimos” **não está comprovado** no ambiente autorizado. O uso de `neondb_owner` com `BYPASSRLS`, criação/replicação e membership em `neon_superuser` é incompatível com least privilege de runtime. A ausência de grants PUBLIC em tabelas é positiva, mas insuficiente.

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

1. **DB sem privilégio mínimo no runtime (alto, bloqueia 2379).** App usa `neondb_owner` com `rolbypassrls`, `rolcreatedb`, `rolcreaterole`, `rolreplication` e membership `neon_superuser`. É necessária uma estratégia autorizada: role de app separada da role de migration/admin, grants mínimos, default privileges e verificação pós-mudança. Qualquer mudança de role/grant em produção exige janela/aprovação; não foi feita.
2. **212 funções públicas executáveis por PUBLIC remanescentes (médio, legado/infra).** 201 funções da app foram revogadas em 23/11/2026; 212 restantes pertencem a `cloud_admin` (extensões/infra Neon) e não puderam ser revogadas pela role atual. Nenhuma é `SECURITY DEFINER`. O gate estático atual só cobre objetos novos após `20261115000000`. Exige plano autorizado com a Neon/infra para as funções de extensão.
3. **T-4.6 — trilha de tentativas clínicas negadas (alto, aberto no `task.md:2381`).** Negações clínicas retornam erro genérico e abortam transação; auditoria atual registra operações autorizadas dentro da transação. Falta trilha durável fora da transação abortada, integrada à avaliação de abuso do invariante 9, sem falso sucesso/texto/indicação de existência de NotaPrivada. Implementação pode exigir mudança de schema/persistência; **não implementada nesta etapa**.
4. **Verificação IAM/KMS/secret store pendente (alto, pendente autorizado).** O código de S3/keyring tem controles, mas falta evidência de IAM least-privilege, KMS/CMK policy, segregação de segredo e rotação em provedor autorizado.
5. **Cofre MFA `MFA_KEYRING` não confirmado na inspeção (médio, confirmar).** O código lê `MFA_KEYRING` (não `AM_MFA_KEYRING`); a inspeção read-only não confirmou sua presença por nome. Confirmar intenção/uso no ambiente autorizado.

## 4. O que mudou nesta etapa (23/11/2026)

- Portado `tests/unit/seguranca-privilegios.test.ts` (de `a894456`) para o `main`; gate executado: 2/2.
- Verificação read-only autorizada no Neon produção e hardening parcial autorizado: `REVOKE EXECUTE ... FROM PUBLIC` aplicado em 201 funções `public` da app (transação commitada, verificada; 413→212 executáveis por PUBLIC; 212 restantes são `cloud_admin`/extensões).
- Portada e atualizada esta revisão de ameaças com evidência.
- Nenhum endpoint, worker, migration, trigger, regra de negócio, bucket ou chave de aplicação foi alterado. A mudança de grants foi DDL operacional autorizada pelo operador.

## 5. Critério 2379 — decisão honesta

**Não marcar como concluído.** Há evidência estática parcial e verificação read-only autorizada, mas os achados altos de privilégio mínimo no DB (role owner/superuser-like) e a falta de verificação IAM/KMS/secret store impedem afirmar “privilégios mínimos”. O T-4.6 também permanece aberto. Antes de produção, esses achados devem ser resolvidos ou formalmente aceitos como bloqueio de release com responsável e janela.
