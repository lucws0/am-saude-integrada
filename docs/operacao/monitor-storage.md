# Verificação diária do armazenamento

## 03/12/2026 — Supabase Free e monitor ativados

Projeto `am-saude-integrada` (`svuxthbikwxokerrgcwz`) criado em São Paulo na
organização cujo plano Free foi confirmado pelo operador. Bucket `anexos`
privado criado e verificado, sem dados clínicos. Credencial guardada em GitHub
Secrets; `.env.local` preservado. Agendamento publicado na branch principal,
diariamente às 03h17 de Maceió. Primeira execução manual real **aprovada**:
https://github.com/lucws0/am-saude-integrada/actions/runs/47103633269
(03/12, 12h14 UTC, commit `715a717`). Cinco testes locais também aprovados.

O deploy Vercel desse commit foi ignorado por regra temporária específica ao
SHA; estado CANCELED confirmado e regra original restaurada. Produção permaneceu
no deploy `dpl_6cYoGgWrS41cGzZuRESAaAb9adn6`, SHA `b45f17e`.

Monitoramento ativo não garante impedir pausa do Free. Entrega de notificações
por e-mail não configurada/validada. Integração dos anexos da aplicação com
Supabase, backup externo e recuperação integrada continuam pendentes.

Implementada em `scripts/operacao/verificar-storage.mjs` e
`.github/workflows/verificar-storage.yml`. Diariamente às 03h17 de Maceió (06h17
UTC), consulta metadados do bucket privado Supabase. Não cria dados, não lista
arquivos e não lê prontuários. Não garante evitar pausa por inatividade, nem
comprova leitura/escrita de objetos, backup ou disponibilidade da aplicação.

## Provisionamento em 03/12/2026

Plano Free confirmado pelo operador. Projeto dedicado `svuxthbikwxokerrgcwz`,
`am-saude-integrada`, região `sa-east-1`, criado e saudável. Bucket `anexos`
privado, limite de arquivo 10 MiB, criado e conferido pela API. Monitor real local
aprovado em 03/12 às 12h12 UTC. Secret e três variáveis configurados no GitHub.
Utilizada secret key padrão do projeto, armazenada somente em GitHub Secrets;
chave dedicada ao monitor permanece melhoria pendente. Não foi lido `.env.local`.

Isso não integra os anexos do aplicativo: o adapter AWS atual ainda precisa ser
adaptado ao Supabase. Nenhum paciente, arquivo clínico ou banco existente migrou.

## Procedimento de ativação

1. Disponibilizar o workflow na branch padrão do repositório e habilitar Actions.
2. Configurar variáveis do repositório `SUPABASE_URL` (URL HTTPS do projeto) e
   `SUPABASE_STORAGE_BUCKET` (nome do bucket privado).
3. Cadastrar `SUPABASE_STORAGE_MONITOR_KEY` em GitHub Actions Secrets: secret key
   de servidor dedicada ou service_role legada. É uma credencial privilegiada;
   nunca usar no navegador, commits ou logs. Restringir acesso administrativo ao
   repositório e revogar/rotacionar a chave quando necessário.
4. Definir `STORAGE_MONITOR_ENABLED=true` e executar manualmente pelo Actions.
5. Configurar notificações de falha do GitHub para o operador e validar entrega.
   O workflow registra falhas; envio de e-mail ainda não foi configurado/testado.

Sem opt-in o job fica ignorado; isso não representa monitor saudável. Depois de
ativado, ausência de configuração, falha HTTP/rede, timeout, resposta inesperada
ou bucket público produzem saída 1, com mensagem opaca. Não há retries ilimitados.
Não usa `.env.local`, dependências npm, artifacts, caches ou serviços AWS.

Agendamento do GitHub pode atrasar ou ser desativado; esta rotina não detecta sua
própria ausência. Monitor externo de heartbeat continua pendente. Franquia do
GitHub Actions depende da conta/repositório; manter cobrança adicional desativada
se custo zero for obrigatório.

## Validação local

`node --test scripts/operacao/verificar-storage.test.mjs`: cinco testes aprovados
com respostas simuladas; nenhum acesso real ao Supabase foi comprovado. Não
executada regressão completa ou conferência por imagens.

Referências:

- https://docs.github.com/en/actions/concepts/workflows-and-actions/notifications-for-workflow-runs
- https://docs.github.com/en/actions/how-tos/troubleshoot-workflows
- https://supabase.com/docs/guides/api/api-keys
