# Estado atual — 03/12/2026

## 03/12 — Regra de agendamento por vínculo

Por decisão do operador, agenda, séries e lista de espera não exigem
correspondência entre especialidade do serviço e habilitação do conselho.
Permanecem vínculo assistencial vigente, conta e perfil clínico ativos,
modalidade, disponibilidade e conflito de horário. Registro do conselho
permanece separado para documentos profissionais que o utilizam. A equipe
cria o registro `Profissional` ao atribuir perfil clínico. Consulta agregada ao
Neon encontrou zero contas clínicas sem registro profissional antes da publicação.

## 03/12/2026 — Links documentais e acessibilidade

`docs/homologacao/decisoes.md`, `docs/regras/fontes-normativas.md` e
`docs/regras/protecao-e-guarda.md` foram restaurados do commit `3ceb0ab`; o link
de `docs/arquitetura/interface.md` para as decisões volta a resolver.

A suíte `tests/e2e/acessibilidade.spec.ts` **não foi reexecutada**: depende de
`tests/setup/` e de PostgreSQL descartável, ausentes neste checkout; não há
PostgreSQL ativo nem Docker neste ambiente. O histórico 12/12 não foi
reproduzido aqui. Validação assistiva humana e regressão completa seguem
pendentes.

## 03/12/2026 — T-0.4 e suíte de interface recuperadas

`docs/arquitetura/interface.md`, o registro histórico da T-0.4 e a suíte
`tests/e2e/interface.spec.ts` foram recuperados do commit baseline `3ceb0ab`.
A suíte passou **14/14** (sete cenários em desktop e mobile) e `npm run check`
saiu com sucesso. A T-0.4 fica verificável no `main`; as demais suítes E2E
históricas continuam ausentes.

## 03/12 — Comando operacional do worker de anexos

Adicionado `npm run worker:anexos`: um lote, opt-in, preflight ClamAV com limpo e
EICAR, storage selecionável, logs opacos e encerramento com desconexão. Quatro
testes focais, tipos e lint aprovados. Host/ClamAV e identidade operacional ainda
pendentes; nenhum anexo de produção liberado nem deploy atualizado. Procedimento
em `docs/operacao/worker-anexos.md`.

## 03/12 — Configuração de produção preparada na Vercel

`STORAGE_PROVIDER`, `SUPABASE_URL`, `SUPABASE_STORAGE_BUCKET` e
`SUPABASE_STORAGE_SECRET_KEY` configuradas somente em production. Chave marcada
como sensitive; nenhum valor secreto registrado em documentos ou logs. Metadata
reconsultada após gravação. `.env.local`, preview e chaveiro clínico preservados.

Inventário somente leitura no Neon: zero `AnexoPrivado` e zero `DocumentoEmitido`
no instante da consulta. Repetir antes do deploy se houver novos registros; não
comprova ausência de objetos órfãos no provedor antigo. Evidências sanitizadas:
`.local/validacao/inventario-storage-20261203.json` e
`.local/validacao/configuracao-vercel-storage-20261203.json`.

Nenhum deploy executado: alias principal continua em
`dpl_6cYoGgWrS41cGzZuRESAaAb9adn6`. Variáveis preparadas não alteram o deployment
existente. Publicação está pendente para preservar a orientação de não atualizar
a prévia. Antes de afirmar anexos utilizáveis, validar worker/ClamAV e o fluxo
completo: existência da variável CLAMAV_SOCKET não comprova scanner em execução.

## 03/12 — Adapter Supabase integrado no código

Anexos, documentos e descarte agora selecionam S3/Supabase por configuração.
Nove testes focais e ensaio real com objeto sintético cifrado aprovados (gravar,
ler, negar acesso público e remover). Bucket ajustado para envelope de 15 MiB;
arquivo original continua limitado a 10 MiB. Prévia não atualizada e segredo do
runtime não provisionado. Ver `docs/operacao/integracao-storage-supabase.md`.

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

> Monitor diário de storage implementado (02/12): cinco testes focais aprovados.
> Ativado em 03/12 com execução real aprovada; notificações pendentes; ver
> `docs/operacao/monitor-storage.md`. Não comprova prevenção de pausa.

> Revisão de 02/12: proposta AWS substituída por prioridade a custo zero.
> Supabase Storage Free escolhido para começar; integração e backup externo
> ainda pendentes. Ver `docs/operacao/arquitetura-backup-storage.md`.

## Atualização operacional de 02/12

**Último avanço:** `pg_dump` completo → cifra AES-256-GCM → `pg_restore` em banco
descartável aprovado, 131 tabelas/7 contagens iguais, 6min52s. Cópia adulterada
recusada; branch/arquivo temporários removidos e chave descartada. Nenhum backup
retido/agendado foi criado. Detalhes em
`docs/operacao/ensaio-dump-cifrado-2026-12-02.md`.

Alerta corrigido para recusar falso sucesso de backup com zero bytes; 10/10
testes focais e `npm run check` aprovados. O usuário delegou as escolhas: AWS S3
em São Paulo, buckets separados, KMS/Secrets Manager, backup diário e alertas
por e-mail definidos em `docs/operacao/arquitetura-backup-storage.md`. AWS ainda
não conectada; provisionamento e ativação pendentes. Nenhuma notificação enviada.

Autenticação Neon/Vercel confirmada. Senha de `am_app_runtime` rotacionada e
variáveis de produção sincronizadas; conexões direta/pooled aprovadas, nenhum
backend anterior à rotação encontrado. Redeploy da mesma versão publicada
`b45f17e` concluído `READY` e alias principal confirmado. Smoke: login/health/CSRF
200; sessão/readiness sem autenticação 401. Não foi ensaiado login de usuário.
Teste negativo com a senha antiga ficou inconclusivo após interrupção da etapa;
detalhes em `docs/operacao/rotacao-runtime-2026-12-02.md`.

As limitações de acesso aos provedores descritas em 01/12 abaixo foram superadas.
Backup externo, objetos/chaves, alertas, carga e homologação continuam pendentes.
Histórico de restauração Neon observado: 6 horas; não comprova backup externo.

Ensaio de recuperação por LSN aprovado no Neon: 131 tabelas, 7 contagens,
escrita sintética revertida, 9,4s. Branch temporária removida e remoção conferida.
Não recupera objetos/chaves nem comprova backup externo; detalhes em
`docs/operacao/ensaio-neon-2026-12-02.md`.

Este resumo prevalece sobre notas históricas do `task.md`. Encerramentos por
decisão administrativa não comprovam execução técnica ou validação profissional.

## Histórico do checkout em 01/12

- A publicação reduzida (`66a7754`) deixou de incluir ferramentas e testes citados
  no planejamento. Nesta revisão foram recuperados scripts de ensaio de backup,
  restore, inventário e supervisão, seus testes focais e configurações de qualidade
  a partir de `cf5b8a9`. Isso não ativa serviços nem altera produção.
- T-7.3 tem conclusão registrada no plano. Não foi repetido seu ensaio de produção.
- T-7.5 a T-7.9 reabertas para os critérios ainda sem evidência operacional.
- Produção na Vercel possui evidência histórica de deploy/smoke, não revalidada
  nesta revisão. Versão publicada e serviços ativos não são inferidos do checkout.
- Regressão completa permanece adiada; nenhuma conferência usa imagens.

## Pendências em ordem

1. Rotação/sincronização concluídas em 02/12; preservar a limitação do teste
   negativo da senha antiga e conferir eventuais consumidores locais/legados.
2. Comprovar backup automático, restauração banco/objetos/chaves, retenção e
   RPO/RTO no ambiente escolhido. Ferramentas recuperadas são para ensaio sintético.
3. Instalar alertas externos e medir 20 usuários concorrentes em ambiente isolado.
4. Suíte E2E de interface recuperada em 03/12 (14/14); recuperar/adaptar as demais
   suítes E2E e realizar validação assistiva humana; executar regressão completa
   quando retomada pelo usuário.
5. Ensaiar rollback, confirmar jobs/storage/cofre e registrar responsáveis,
   homologações profissionais e treinamento.

## Limitações registradas em 01/12 (acesso superado em 02/12)

Não há ferramenta conectada para Vercel/Neon nem credenciais desses provedores
no processo. `.env.local` não foi lido. Rotação de segredo, instalação externa,
ativação de workers e verificações do provedor não foram executadas.
Validação profissional e treinamento exigem participação dos responsáveis.

## Verificação

`npm run test:unit` executa somente a suíte recuperada neste checkout, não os
milhares de cenários históricos. `npm run check` verifica lint, tipos e formato.
Resultados atuais e limitações em `docs/homologacao/diario.md`.

Rodada focal desta revisão: **83/83 testes**, incluindo preferência do menu com
armazenamento bloqueado. Correções adicionais: consulta da navegação movida para
infraestrutura, importação sem uso removida e formatação regularizada. Node local
26.8.1; runtime declarado da aplicação 24.x, ainda requer conferência nesse runtime.
Procedimento para as dependências externas em `docs/operacao/pendencias-producao.md`.

`npm run check` final aprovado, saída 0 (lint, tipos e formato), registrado no
diário e em `.local/validacao/check-20261201.log`. Sem deploy ou push nesta revisão.
