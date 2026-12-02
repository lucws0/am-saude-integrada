# Rotação da credencial de runtime — 02/12/2026

## Escopo e execução

Autorização: continuidade solicitada após apresentar a sequência de conferência,
rotação, sincronização da Vercel e verificação. Somente a senha da role
`am_app_runtime` no projeto Neon `am-saude-integrada-db`, branch `main`, foi trocada.
Não foram alterados senha de usuário do sistema, schema, dados clínicos ou grants.

- Autenticação Neon confirmada; sessão Vercel renovada pelo CLI após HTTP 403.
- Atributos da role conferidos: sem superuser, createdb, createrole, replication
  ou bypassrls. Conexão anterior verificada antes da operação.
- Reset de senha confirmado pelo Neon em `2026-12-02T13:30:18Z`.
- `DATABASE_URL` e `DATABASE_URL_UNPOOLED` de produção atualizadas mantendo o
  tipo sensível e o escopo exclusivo de produção. Preview não alterado.
- Conexões novas direta e pooled com TLS validado: `SELECT 1` aprovado.
- Consulta administrativa não encontrou sessões de `am_app_runtime` iniciadas
  antes da rotação; não foi necessário encerrar sessões.
- Redeploy solicitado reutilizando a versão publicada, SHA
  `b45f17ebbc48bbe475c43fce4e0a9b1a6f866964`, sem publicar alterações locais.
  Anterior: `dpl_9TTLRUsZAAeBTCVKhQkTuSie93sr`.
  Novo: `dpl_6cYoGgWrS41cGzZuRESAaAb9adn6`.

## Ocorrências e limites

A montagem inicial de URI não preservava caracteres percentuais da senha;
detectada antes do reset e corrigida com codificação de componente. O primeiro
PATCH da Vercel, reenviando tipo/escopo, foi recusado com HTTP 400 após o reset.
Retomada com atualização apenas de `value` aprovada; não houve novo reset nem
restauração da senha exposta. Houve janela de transição entre reset e redeploy.

O teste independente de rejeição da senha anterior não foi concluído: a etapa
interrompida descartou o segredo mantido apenas em memória. A troca foi confirmada
pelo endpoint de reset e pelas novas conexões; não apresentar isso como teste
negativo executado com a credencial antiga.

Nenhum segredo foi escrito neste documento, no registro de evidência ou nos
argumentos de processo. `.env.local` não foi lido nem atualizado. Consumidores
locais desse arquivo podem precisar de sincronização posterior.

Env vars legadas `POSTGRES_*`/`PG*` ainda existem na integração Vercel e incluem
conexão owner; não foram alteradas nesta operação. O cliente da aplicação usa
`DATABASE_URL`. A revisão das credenciais administrativas/integração permanece
separada. Login autenticado de usuário e escrita clínica não foram ensaiados.

## Backup

API Neon confirmou PostgreSQL 18 e `history_retention_seconds = 21600` (6 horas).
Isso não comprova backup externo cifrado, recuperação de objetos/chaves ou RTO.
T-7.5 permanece aberta.

## Evidência

Registro local sem segredos: `.local/validacao/rotacao-runtime-20261202.json`.
Deploy confirmado `READY`; alias `am-saude-integrada.vercel.app` transferido do
deployment anterior para o novo e reconferido pela API. Smoke sem autenticação:
`/login`, `/api/health` e `/api/auth/csrf` = 200;
`/api/sessao` e `/api/readiness` = 401. Nenhum screenshot.

Referências operacionais:
[reset de senha Neon](https://neon.com/docs/reference/api/branches/reset-project-branch-role-password),
[edição de variável Vercel](https://vercel.com/docs/rest-api/projects/edit-an-environment-variable),
[redeploy por ID](https://vercel.com/docs/rest-api/deployments/create-a-new-deployment).
