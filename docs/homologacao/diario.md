# Diário de execução

## 03/12/2026 — Links de interface e viabilidade da acessibilidade

Restaurados do commit `3ceb0ab` para o `main`: `docs/homologacao/decisoes.md`,
`docs/regras/fontes-normativas.md` e `docs/regras/protecao-e-guarda.md`. O link
`../homologacao/decisoes.md` em `docs/arquitetura/interface.md` volta a resolver,
assim como os links internos entre os três documentos.

Avaliada a reexecução de `tests/e2e/acessibilidade.spec.ts` (commit `cf5b8a9`):
a suíte depende de `tests/setup/` (banco efêmero, storage, migrations) e de
PostgreSQL descartável, ausentes neste checkout. Não há PostgreSQL ativo na porta
configurada nem Docker neste ambiente; a suíte não foi restaurada nem executada.
O resultado histórico 12/12 não foi reproduzido aqui. Validação assistiva humana
e regressão completa continuam pendentes.

## 03/12/2026 — T-0.4 verificada e evidência restaurada

Restaurados do commit baseline `3ceb0ab` para o `main`: `docs/arquitetura/interface.md`,
`playwright.config.ts`, `tests/e2e/interface.spec.ts`, `tests/e2e/fixtures.ts` e
`tests/fixtures/pacientes.ts`. O documento e o registro histórico da T-0.4 estavam
ausentes neste checkout; a suíte E2E também não estava presente.

`npx playwright test --config=playwright.config.ts`: **14/14 aprovados** (sete
cenários em desktop e mobile), 1,8 min. Cobre início/idioma/teclado/health, cinco
perfis, estados e recuperação, formulário/foco/Escape, cancelamento sem
persistência, filtros/busca/layout e estabilidade do login.

`npm run check` também foi aprovado (lint, tipos e Prettier), saída 0, em
03/12/2026.

Nenhuma alteração de produção, banco, dependências ou regra de negócio. O teste
foi executado no checkout atual; não é uma nova homologação profissional.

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

## 02/12/2026 — Infraestrutura definida por delegação do operador

Escolhidos AWS S3 São Paulo, buckets separados, KMS/Secrets Manager, backup
diário via GitHub Actions/OIDC e alertas CloudWatch/SNS por e-mail. Política e
limites em `docs/operacao/arquitetura-backup-storage.md`. Escolha de provedor
resolvida; acesso AWS e implantação continuam pendentes. Documentação apenas:
sem recursos pagos criados, alterações de produção, imagens ou regressão completa.

## 02/12/2026 — Dump cifrado e restauração completos no ensaio

`pg_dump`/`pg_restore` 18.6, pacote local conferido por SHA-256 com metadados do
pacman. Exportação completa de cópia isolada, cifra AES-256-GCM e teste de
adulteração aprovados. Restauração em database vazio na mesma branch descartável:
estrutura de 131 tabelas e 7 contagens iguais, **412.402ms**. Branch, arquivo
temporário e chave descartados; remoção da branch confirmada pela API.
Tentativas anteriores expuseram conflito de schema e falta de extensão no dump
limitado; fluxo final exporta o banco inteiro, incluindo `btree_gist`. Principal
sem escrita. Detalhes e limites em `docs/operacao/ensaio-dump-cifrado-2026-12-02.md`.
Não comprova cofre/objetos, roles/grants, backup retido/agendado nem RTO garantido.

`npm run check` aprovado, saída 0, após a correção do alerta de arquivo vazio;
log `.local/validacao/check-backup-20261202.log`. Rodada focal **10/10 aprovada**.
Destino definitivo de backup e serviço de anexos solicitados ao usuário; não
foram inferidos ou ativados enquanto essa informação permanece ausente.

## 02/12/2026 — Alerta de backup vazio

Corrigido falso saudável: `sucesso: true` com zero bytes agora retorna evidência
inválida. Falha declarada com zero bytes continua classificada como falha de
backup. `npm run test:unit -- tests/unit/alertas-backup.test.ts`: **10/10 aprovados**,
1,18s, log `.local/validacao/alertas-backup-20261202.log`. Não envia notificações
externas e não ativa agendador. Conferência sem imagens ou regressão completa.

## 02/12/2026 — Ensaio de recuperação no provedor

Branch Neon restaurada por LSN com acesso isolado; estrutura de 131 tabelas e
contagens de 7 grupos coincidiram com a origem. Escrita sintética em tabela
temporária seguida de rollback aprovada. Duração 9.361ms, sem escrita na origem.
Branch do ensaio removida e ausência confirmada pela API. Evidência e limites em
`docs/operacao/ensaio-neon-2026-12-02.md`. Tentativa inicial HTTP 401 não criou
recursos; CLI renovou sessão antes da execução. Sem imagens, dados clínicos em
logs, cofre/objetos, backup externo, teste de perda do provedor ou garantia de RTO.

## 02/12/2026 — Rotação e redeploy do runtime

Neon e Vercel autenticados. Role mínima conferida; reset de senha confirmado,
duas variáveis sensíveis exclusivas de produção atualizadas e conexões TLS
direta/pooled aprovadas. Nenhuma sessão anterior à rotação encontrada.
Redeploy `dpl_6cYoGgWrS41cGzZuRESAaAb9adn6` chegou a `READY`, preservando SHA
publicado `b45f17ebbc48bbe475c43fce4e0a9b1a6f866964`. Alias principal atualizado.
Smoke: login/health/CSRF 200 e sessão/readiness 401 sem autenticação.
Ocorrência HTTP 400 na primeira atualização de ambiente resolvida com PATCH
somente do valor; senha antiga não foi restaurada. Teste independente da
credencial antiga não concluído, sem alegação de rejeição testada. Sem screenshots
ou leitura de `.env.local`; nenhum dado clínico ou schema alterado.
Registro completo em `docs/operacao/rotacao-runtime-2026-12-02.md`.

## 01/12/2026 — Correção da prontidão operacional

Conferência identificou que o checkout de publicação não continha ferramentas de
operação, testes nem configurações citados como disponíveis. Recuperados do
histórico `cf5b8a9`: scripts de operação, testes focais e procedimentos. Mantidas
as versões atuais das dependências.

T-7.5 a T-7.9 reabertas; critérios sem comprovação deixaram de estar marcados como
concluídos. O histórico das decisões foi preservado e as notas de 13–14/11 foram
identificadas como históricas. Recriado `docs/estado-atual.md`.

Primeira rodada após recuperação: 68 testes aprovados, uma suíte não coletada
porque o marcador `server-only` impede importação em Node comum. Adicionado mock
somente desse marcador na suíte de supervisão; código de produção preservado.

Não houve leitura de `.env.local`, screenshots, regressão completa, deploy,
rotação de segredo, instalação de alertas ou acesso ao banco de produção.
Credenciais de Vercel/Neon ausentes no processo e ferramentas dos provedores não
disponíveis; validações externas e profissionais continuam explicitamente abertas.

Verificação posterior encontrou importação sem uso em psicologia, acesso direto
ao banco na camada de interface e sincronização de estado no efeito do menu.
Corrigidos: remoção da importação, contexto de navegação movido para infraestrutura
de identidade e preferência financeira com `useSyncExternalStore`, snapshot de
servidor estável e fallback em memória. A escolha explícita de fechar o submenu
agora prevalece inclusive na rota financeira. Dois testes cobrem notificação,
remoção da assinatura e armazenamento bloqueado. Arquivos apontados pelo Prettier
receberam somente formatação, além das correções descritas.

Resultado focal final: **83/83 testes**, 14 arquivos, 8,18s, em
`.local/validacao/operacao-20261201-final.log` (`npm run test:unit`). Não representa
reexecução dos milhares de testes históricos nem ensaio de banco/produção.
Ambiente desta rodada: Node 26.8.1; a aplicação declara Node 24.x, portanto esta
rodada não substitui validação no runtime de produção.

O typecheck detectou incompatibilidades das ferramentas históricas com o estado
atual: `passWithNoTests` movido para a configuração raiz do Vitest e etapa
`anonimizacao` adicionada à fixture em memória (sem cadastro a anonimizar).
Dois cenários novos comprovam a sequência completa da fixture e interrupção
antes da conferência quando a anonimização falha. Não é restore de produção.

Verificação final: **`npm run check` aprovado, saída 0**, incluindo ESLint sem
avisos, TypeScript e Prettier global. Log: `.local/validacao/check-20261201.log`.
Nenhum deploy ou push foi executado. Pendências operacionais externas permanecem
abertas nos documentos de backup, carga, release, acessibilidade e entrega.

## T-0.4 — Navegação e linguagem visual (registro recuperado)

Registro original de 31/10/2026, recuperado do commit `3ceb0ab` em 03/12/2026 para fechar a evidência citada no `task.md`. Não representa nova execução.

Data: 31/10/2026. Estado: referência de interface e protótipo concluídos para revisão. Não implementa autenticação, autorização real ou módulos de negócio.

### Entregas

- `docs/arquitetura/interface.md`: mapa por perfil e destinos planejados de pacientes, agenda, prontuário, financeiro, indicadores, relatórios e equipe; regras de responsive, componentes, linguagem e estados.
- `src/shared/ui/tokens.css`: cores semânticas, fontes locais, espaçamento, forma, foco e movimento. A página inicial consome a mesma base; seu título grande foi limitado à tela de espera.
- `src/shared/ui/componentes.tsx`/`componentes.css`: botões com variantes, selos, estados de carregamento/vazio/erro/negado e diálogo nativo com foco modal, circulação de Tab/Shift+Tab e Escape.
- `src/app/prototipo/`: fixtures visuais, navegação para cinco perfis, agenda dia/semana com filtros, prévias dos demais módulos, busca, confirmação de cancelamento, formulário com validação e feedback em memória.
- Rota exige `AM_EXIBIR_PROTOTIPOS=true` em desenvolvimento; em produção retorna 404 mesmo com a variável ativada. Sem link público na página inicial, banco, gravação, localStorage ou alteração de políticas clínicas.
- README com instruções de abertura e task.md com evidência da tarefa. Nenhuma dependência ou lockfile mudou.

### Evidências de QA

- `npm run check`: lint, geração de tipos/tsc e formatação; `npm run build`: build e preparo standalone, verificados na conclusão.
- Playwright temporário em `/tmp/am-clinica-qa`, sem antecipar a suíte de T-0.5: sete viewports, 1440×900, 1280×800, 1024×768, 768×1024, 390×844, 360×800 e 320×640. Agenda diária/semanal sem overflow horizontal da página; tabela financeira com rolagem interna acessível.
- Cinco perfis e todos os destinos permitidos no protótipo percorridos. Administração/recepção/financeiro sem menu de prontuário; profissionais com amostra da própria agenda; financeiro sem ação de agendar. Trata-se de simulação de apresentação, não teste da futura política do servidor.
- Estados de carregamento, vazio, erro recuperável e acesso negado; recuperação, busca vazia, filtros de profissional/local, formulário inválido/válido, Escape e cancelamento simulado exercitados.
- Verificação complementar: Tab/Shift+Tab no diálogo, retorno ao acionador, formulário mobile, movimento reduzido, nome longo e rolagem financeira. Foco dos campos nativos de data/horário conferido por `document.activeElement`; o seletor CSS `:focus` não capturava corretamente o foco interno desses controles no teste inicial.
- Smoke HTTP: desenvolvimento sem opt-in retornou 404 em `/prototipo`; build e start de produção com opt-in ativado também retornaram 404, sem conteúdo da demonstração. Início e health responderam 200 nos dois casos. Servidores de verificação foram encerrados.
- Dez pares de texto/fundo dos tokens medidos: contraste entre 4,93:1 e 10,82:1; todos acima de 4,5:1. Sem indicação de estado apenas por cor.
- Screenshots desktop/mobile inspecionados em `.local/qa-t04`; resultados do percurso em `resultado.json`. Após reinício com cache limpo, percurso final sem pageerrors, erros de console ou avisos de hidratação.
- Inspeção identificou e corrigiu: colunas estreitas na semana (largura total e fonte ampliada), ação de cancelamento comprimindo dados no mobile (linha própria), foco/erros de formulário e ação de nova sessão indevida no estado negado. Também foi incluída orientação de rolagem da tabela no mobile.
- Rubrica interna da skill: 15/16 (adequação 2, hierarquia 2, estados 2, acessibilidade 1, responsividade 2, visual 2, desempenho 2, verificação 2). Não houve teste com leitor de tela real. Scripts heurísticos da skill não foram executados; revisão direta, contraste e testes de navegador foram priorizados.

### Limitações e execução

As regras de negócio de agenda, recorrência, prontuário e financeiro não foram antecipadas. Atos de confirmar/cancelar são demonstrações locais e não verificam disponibilidade nem geram cobranças. Indicadores/valores são ilustrativos, sem certificação de fórmulas. Aprovações de T-0.3 permanecem pendentes.

O build inicial no sandbox encontrou bloqueio de porta no processamento CSS. A falha também persistiu no cache da tentativa seguinte; cache/build gerados foram preservados em `.local/backup-next-t04`, o servidor foi reiniciado e a verificação final foi feita com cache limpo e execução autorizada fora do sandbox. Não houve alteração de fontes ou uso de fallback para simular build aprovado. Um aviso de hidratação observado durante revisões com HMR foi investigado com reinício limpo e captura de erros de console no percurso final.

O protótipo define direção visual e navegação, mas não constitui sistema homologado nem autorização de acesso a dados reais. Próxima tarefa: T-0.5 — infraestrutura de testes e CI.
