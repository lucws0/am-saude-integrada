# Plano de desenvolvimento — AM Saúde Integrada

> 03/12: a agenda, as séries e a lista de espera agora usam vínculo ativo entre
> paciente e profissional, sem cruzar especialidade do serviço com habilitação
> do conselho. Conta e perfil clínico ativos continuam exigidos. O registro do
> conselho permanece separado para documentos profissionais que o utilizam.

> 03/12: comando do worker de anexos implementado e preflight testado.
> Instalação/ensaio com ClamAV real pendentes; ver `docs/operacao/worker-anexos.md`.

> 03/12: adapter Supabase integrado no checkout e ensaiado com objeto cifrado.
> Segredo de production configurado em 03/12; publicação e fluxo com scanner pendentes; ver
> `docs/operacao/integracao-storage-supabase.md`.

> Monitor diário de storage implementado (02/12): cinco testes focais aprovados.
> Ativado em 03/12 com execução real aprovada; notificações pendentes; ver
> `docs/operacao/monitor-storage.md`. Não comprova prevenção de pausa.

> Revisão de 02/12: proposta AWS substituída por prioridade a custo zero.
> Supabase Storage Free escolhido para começar; integração e backup externo
> ainda pendentes. Ver `docs/operacao/arquitetura-backup-storage.md`.

## Visão geral

Sistema web em português do Brasil para uma clínica de pequeno porte com psicologia e fisioterapia. Este documento orienta o Codex em tarefas executáveis, com agendamento e financeiro como módulos centrais. Inclui pacientes, registros clínicos, permissões, documentos, indicadores e operação segura.

Este arquivo contém apenas planejamento. Nenhuma tarefa deve iniciar implementação de outra tarefa implicitamente. As caixas começam desmarcadas; marcar apenas com evidência verificável.

## Suposições e decisões iniciais

- Uma clínica e uma unidade no MVP; não implementar SaaS ou multiempresa. Todas as operações exigem autenticação, salvo login e recuperação de conta.
- Fuso da clínica: `America/Maceio`, configurável; instantes persistidos em UTC, datas civis e recorrências interpretadas no fuso da clínica. Moeda BRL, apresentação `pt-BR`.
- Stack definida em T-0.1 (versões e decisões em `docs/arquitetura/stack.md`): Next.js com App Router, TypeScript estrito, Node.js LTS, PostgreSQL, Prisma ORM/migrations, NextAuth/Auth.js com credenciais internas, JWT e registro próprio de sessão revogável consultado no banco por operação protegida, Zod, React Hook Form, Tailwind CSS, componentes acessíveis Radix, consulta de agenda com listas semânticas/grade CSS (ADR-005; FullCalendar Standard permanece candidato para grade por hora) e biblioteca de recorrência compatível com RFC 5545. Dependências e licenças serão verificadas antes de fixar versões.
- Monólito modular com páginas e endpoints no mesmo projeto; worker Node separado para tarefas periódicas e PDFs. PostgreSQL armazena fila durável/outbox; sem Redis obrigatório no MVP.
- Arquivos privados em storage compatível com S3; ambiente local com emulador S3rver apenas para dados fictícios. PDFs gerados no servidor com biblioteca que suporte português e fontes incorporadas; armazenamento privado e versionado.
- Vitest para domínio e autorização; testes de integração em PostgreSQL real e Playwright para fluxos essenciais. Docker Compose para banco e emulador de storage locais; imagem de aplicação e worker para produção.
- Sem integração bancária no MVP. Pix, cartão, dinheiro e convênio são registros internos; marcar pagamento não inicia transação externa. Registrar convênio não significa transmitir guia TISS.
- Sessões individuais, com um paciente, um profissional e uma sala presencial obrigatória na regra inicial. Atendimento online dispensa sala e exige URL HTTPS válida. Grupos e múltiplos profissionais simultâneos ficam fora do MVP.
- Recorrência semanal com intervalo de semanas, dias da semana, horário e duração; término por data ou quantidade obrigatória. Horizonte máximo inicial de 12 meses e 500 ocorrências por operação, configurável. Sem séries infinitas silenciosas.
- Comparecimento é estado da sessão; conclusão clínica é evento separado. A cobrança automática ocorre na conclusão autorizada, uma vez, independentemente da existência de nota privada.
- Política inicial de falta/cancelamento: não cobrar automaticamente; permitir decisão explícita de pessoa autorizada com justificativa. Regras contratuais podem mudar esta política, com versionamento.
- Pacotes são pré-pagos por paciente e serviço, sem transferência automática; saldo não pode ficar negativo. Mensalidade cobre o serviço e período contratados; não depende de quatro ou cinco semanas no mês.
- Mensalidade inicial de psicoterapia: mês civil completo por paciente/serviço/profissional, início no primeiro dia de mês futuro, valor mensal pactuado explícito, vencimento limitado ao último dia existente e sem pro rata automático. Cancelamento/alteração preservam histórico; detalhes em `docs/regras/mensalidades.md`.
- Repasse inicial incide no valor efetivamente recebido, com regra fixa ou percentual por profissional/serviço; estorno gera ajuste. Impostos, folha e emissão fiscal não fazem parte do MVP.
- Profissionais podem acumular perfis. Administração não concede acesso clínico por si só. Nota psicológica privada é visível exclusivamente ao psicólogo autor na aplicação, inclusive quando o administrador também for psicólogo.
- Acesso exclusivo na aplicação não promete inacessibilidade a operadores com controle de banco, chaves ou infraestrutura. Criptografia e controles operacionais reduzem esse risco; eventual exigência de sigilo criptográfico até contra a infraestrutura exige nova arquitetura.
- Guarda, conteúdo de documentos, assinatura, atendimento de menores, acesso do titular e sucessão de custódia precisam de validação por responsáveis clínicos e assessoria jurídica antes da produção. Não fixar prazo de descarte com base apenas em uma resolução isolada.
- Exclusão a pedido não apaga automaticamente prontuários sob obrigação de guarda. Consentimento é registrado, mas não é a única base legal possível para tratamento em saúde.
- Metas iniciais: 20 usuários simultâneos, 50 mil sessões, listagens paginadas e p95 inferior a 2 segundos nas operações comuns em ambiente de referência; definir carga e medir em T-7.7.

## Convenções e execução pelo Codex

- Código, tipos de domínio, rótulos, mensagens e documentação em português do Brasil; nomes de identificadores sem acentos. Diretórios técnicos/framework podem manter inglês. Datas e valores nunca são strings formatadas no domínio.
- Separar apresentação, casos de uso, domínio e infraestrutura. Componentes não acessam Prisma diretamente; autorização acontece no servidor em cada operação, inclusive leituras, PDFs, jobs e downloads.
- IDs UUID; dinheiro em centavos inteiros, percentuais em pontos-base; arredondamento comercial por item com regra documentada. Não usar ponto flutuante para dinheiro.
- Validar entradas no servidor com Zod. Respostas de erro estáveis, sem stack trace ou dados de saúde. Paginação obrigatória e limites em consultas, upload e exportação.
- Negar por padrão; DTOs por finalidade impedem que notas privadas cheguem a telas administrativas. Ausência do botão não substitui autorização.
- Não registrar conteúdo clínico, documentos, tokens, URLs de teleatendimento ou dados pessoais em logs operacionais. Auditoria contém metadados mínimos, sem corpo clínico.
- Transações e constraints garantem invariantes concorrentes; idempotência para conclusão, financeiro, jobs e emissão. Atualizações concorrentes usam versão otimista onde necessário.
- Registros clínicos finalizados são imutáveis: correção por adendo com autoria e data. Registros financeiros liquidados usam estorno e ajuste, sem apagar histórico.
- Alterações de esquema somente por migration versionada. Nunca usar sincronização destrutiva de esquema em produção. Segredos fora do Git; dados reais proibidos em seeds, screenshots e testes.
- Para cada tarefa: ler dependências e decisões, limitar escopo, implementar, executar verificações relevantes, registrar evidência e pendências. Se depender de decisão externa, documentar bloqueio e seguir apenas tarefas independentes.
- Cada tarefa deve caber em uma sessão de trabalho do Codex. Se não couber, dividir em subtarefas com IDs derivados, escopo e critérios antes de implementar; não ampliar o escopo silenciosamente.
- Ao concluir, registrar no diário a tarefa, arquivos alterados, comandos de validação, resultados e limitações. Não declarar homologação clínica/jurídica sem aprovação humana registrada.

## Estrutura de pastas proposta

```text
src/
  app/                    # rotas, layouts, handlers e páginas
  modules/
    identidade/ pacientes/ agenda/ prontuario/ financeiro/ relatorios/
      domain/ application/ infrastructure/ ui/
  shared/
    auth/ crypto/ database/ storage/ audit/ validation/ ui/ time/
  workers/                # fila, outbox e tarefas periódicas
prisma/
  schema.prisma
  migrations/
  seed/
tests/
  unit/ integration/ e2e/ fixtures/
docs/
  arquitetura/ regras/ seguranca/ operacao/ homologacao/
infra/                    # Docker, deploy e configuração de serviços
scripts/                  # manutenção controlada e validação
public/                   # apenas recursos públicos sem dados de pacientes
```

## Modelo de dados inicial

Todos os registros aplicáveis terão `id`, `criadoEm`, `atualizadoEm` e versão. Exclusão lógica serve à operação, não substitui política de retenção. Índices, unicidade e chaves estrangeiras serão definidos nas migrations por módulo.

| Entidade                                                                | Campos e relações essenciais                                                                                                                                                              |
| ----------------------------------------------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Usuario                                                                 | E-mail normalizado único, hash de senha, ativo, sessões revogáveis; N:N Perfil por UsuarioPerfil. Sem senha padrão.                                                                       |
| Profissional                                                            | Usuario 0..1:1, nome, especialidade, conselho/UF/número, ativo; 1:N disponibilidade, sessões e regras de preço/repasse.                                                                   |
| Paciente                                                                | Nome, nome social, nascimento, documento opcional, contatos, endereço, situação; N:N Profissional por VinculoAssistencial com vigência e finalidade.                                      |
| ResponsavelLegal / ContatoEmergencia                                    | N:1 Paciente, contatos e relação; responsabilidade com validade e comprovação privada.                                                                                                    |
| Convenio / PlanoPaciente                                                | Convênio, plano, matrícula e validade opcionais; Paciente 1:N PlanoPaciente.                                                                                                              |
| Consentimento                                                           | Paciente, versão do termo, finalidade, base legal relacionada, aceite/recusa/revogação, signatário e evidência; histórico preservado.                                                     |
| Sala / Servico / Disponibilidade                                        | Sala ativa; serviço com especialidade/duração; janelas locais por profissional; calendário de exceções.                                                                                   |
| Sessao                                                                  | Paciente, Profissional, Servico, Sala opcional, início/fim UTC, modalidade, URL protegida, status, conclusão, motivo e versão; SérieRecorrente opcional.                                  |
| SerieRecorrente / ExcecaoSerie                                          | Regra semanal, fuso, limite, horário local e versão; 1:N Sessao e exceções por ocorrência original única, com cancelamento ou substituição.                                               |
| HistoricoSessao / BloqueioHorario / ListaEspera                         | Transições com ator/motivo; bloqueio por profissional/sala; espera com serviço, preferência, prioridade e estado, sem agendar automaticamente.                                            |
| Prontuario                                                              | Paciente + especialidade, vínculo assistencial; 1:N avaliações, evoluções e documentos. Sem conceder acesso global ao cadastro do paciente.                                               |
| AvaliacaoFisioterapia / Evolucao / PlanoTratamento / ExercicioPrescrito | Autor, sessão quando aplicável, versão e conteúdo clínico cifrado; EVA entre 0 e 10; finalização/adendos e histórico.                                                                     |
| RegistroPsicologico / NotaPrivada                                       | Registro profissional mínimo e documento conforme validação clínica; NotaPrivada ligada ao paciente/sessão e exclusivamente ao psicólogo autor, com payload cifrado separado.             |
| Anexo / Documento                                                       | Chave privada do objeto, hash, MIME, tamanho, classificação clínica/administrativa, autor, versão e política de acesso; nunca URL pública persistida.                                     |
| TabelaPreco / RegraRepasse                                              | Vigência, profissional/serviço, valor ou percentual; snapshot da regra efetiva em cada lançamento.                                                                                        |
| Pacote / MovimentoPacote                                                | Paciente, serviço, quantidade, preço, validade e situação; razão de créditos, reservas, consumo e devolução com referência única à sessão/evento. Saldo derivado e validado na transação. |
| ContratoMensalidade / Competencia                                       | Paciente, serviço/profissional, valor, vencimento e vigência; competência mensal única por contrato, com política de cobertura explícita.                                                 |
| ProcessamentoMensalidade                                                | Estado operacional por contrato/clínica: versão, próxima elegibilidade, código seguro e falhas consecutivas; o item emitido continua sendo a referência do trabalho concluído.            |
| Cobranca / ItemCobranca                                                 | Paciente/pagador, origem, competência, vencimento, desconto autorizado e valor snapshot; sessão/pacote/mensalidade como origem rastreável.                                                |
| Pagamento / AlocacaoPagamento / Estorno                                 | Valor, data, método e referência; pagamento N:N cobrança por alocação; suporte a parcial e múltiplas formas, estornos sem apagar original.                                                |
| ContaPagar / MovimentoCaixa / FechamentoCaixa                           | Credor, categoria, vencimento/liquidação; movimentos por data contábil e caixa; fechamento com saldo e ajustes posteriores rastreáveis.                                                   |
| Repasse / ItemRepasse                                                   | Profissional e período, regra snapshot, base recebida, valor devido/pago e ajustes de estorno; alocação de recebimento única por regra.                                                   |
| EventoAuditoria / SolicitacaoTitular / PoliticaRetencao                 | Ator, ação, recurso, resultado e instante; pedido com identidade verificada e decisão; guarda por categoria, bloqueio legal e descarte aprovado.                                          |
| Job / Outbox / ChaveIdempotencia                                        | Estado, tentativas, próxima execução e chave única; payload mínimo sem prontuário em texto aberto.                                                                                        |

### Matriz mínima de autorização

| Recurso                                  | Admin                               | Recepção                                             | Psicólogo                                     | Fisioterapeuta             | Financeiro                         |
| ---------------------------------------- | ----------------------------------- | ---------------------------------------------------- | --------------------------------------------- | -------------------------- | ---------------------------------- |
| Usuários e configuração                  | Gerir                               | Não                                                  | Próprio perfil                                | Próprio perfil             | Próprio perfil                     |
| Cadastro administrativo de pacientes     | Gerir                               | Gerir                                                | Pacientes vinculados                          | Pacientes vinculados       | Identificação mínima para cobrança |
| Agenda                                   | Todas                               | Todas                                                | Própria                                       | Própria                    | Consulta mínima para cobrança      |
| Registro clínico de fisioterapia         | Não pelo perfil admin               | Não                                                  | Não por padrão                                | Vinculado e autorizado     | Não                                |
| Registro psicológico/documentos clínicos | Não pelo perfil admin               | Não                                                  | Próprios/vinculados conforme política clínica | Não                        | Não                                |
| Nota psicológica privada                 | Nunca pelo perfil admin             | Nunca                                                | Somente autor                                 | Nunca                      | Nunca                              |
| Financeiro                               | Gerir                               | Receber/emitir recibo; sem repasses e contas a pagar | Própria produção e repasse                    | Própria produção e repasse | Gerir                              |
| Relatórios                               | Operacionais/financeiros            | Operacionais                                         | Próprios                                      | Próprios                   | Financeiros                        |
| Exportação clínica do titular            | Encaminhar pedido, sem ler conteúdo | Encaminhar pedido                                    | Produzir escopo autorizado                    | Produzir escopo autorizado | Sem conteúdo clínico               |

Perfis acumulados somam permissões concedidas, mas nunca removem a condição de autoria de NotaPrivada. Histórico de acesso após encerramento de vínculo e custódia em desligamento devem ser aprovados em T-0.3. Não haverá função genérica de “superadmin lê tudo”.

### Pendências assistenciais mapeadas em T-0.3

A matriz `docs/homologacao/decisoes.md` contém propostas pendentes de aprovação, não homologações. Antes de T-4.1, resolver D-04: organização do dossiê multiprofissional único com conteúdo compartilhável mínimo e registros restritos de especialidade. A matriz acima continua negando acesso clínico administrativo e preservando NotaPrivada exclusivamente do autor; nenhuma proposta autoriza ampliar essa leitura. D-06 precisa resolver custódia em desligamento/incapacidade sem reatribuir autoria ou criar bypass de admin. Guarda e descarte dependem de D-07/D-08/D-09 e T-7.1. Desenvolvimento com dados fictícios pode prosseguir; produção clínica depende dos pareceres aplicáveis em T-7.9.

## Regras críticas transversais

1. Intervalos de agenda são semiabertos `[início, fim)`: sessões adjacentes são permitidas. Cancelado/remarcado não ocupa agenda; demais estados e bloqueios ativos ocupam. Conflitos de paciente também serão verificados por padrão.
2. Conflito deve ser impedido no banco sob concorrência, incluindo bloqueio versus sessão. Uma tabela de reservas comum, com constraints de exclusão PostgreSQL por recurso e intervalo, é a solução inicial; migrations SQL customizadas são permitidas junto ao Prisma.
3. Série é materializada em sessões. Editar uma ocorrência gera exceção persistente; editar “esta e próximas” encerra a série anterior e cria sucessora, sem modificar sessões passadas/finalizadas ou exceções já acordadas. Operação com conflitos falha integralmente, exibindo todas as datas afetadas.
4. Remarcar preserva sessão original como `remarcado`, cria substituta ligada à original e transfere reserva de pacote quando cabível. Histórico e origem de série permanecem rastreáveis; links não podem formar ciclos.
5. Estados permitidos: agendado → confirmado/compareceu/faltou/cancelado/remarcado; confirmado → compareceu/faltou/cancelado/remarcado. Correção de estado terminal exige permissão específica e justificativa; conclusão exige compareceu e não ocorre para sessão futura. Reversão de conclusão exige fluxo financeiro compensatório.
6. Conclusão usa exatamente uma cobertura: avulsa, pacote ou mensalidade. Não duplicar cobrança avulsa de sessão coberta. Inadimplência não bloqueia automaticamente atendimento clínico.
7. Reserva de pacote reduz disponibilidade, consumo ocorre na conclusão e cancelamento elegível devolve a reserva. Consumo/devolução são eventos idempotentes. Mudança de cobertura exige ajuste explícito, nunca edição destrutiva.
8. Jobs são executados pelo menos uma vez; efeitos são idempotentes. Não prometer execução exatamente uma vez. Gerar competência mensal por chave única de contrato/período.
9. Leitura clínica, inclusive exportação/download e tentativas negadas, gera auditoria. Falha ao registrar auditoria impede entrega do conteúdo clínico. Auditar antes da emissão de credencial temporária de download e registrar o acesso ao objeto quando disponível.
10. Aplicar TLS, cifragem de storage/backups e cifragem de campo clínica com AEAD, nonce único, versão de chave e contexto autenticado. Chaves ficam fora do banco e do Git, sob gestão de segredos/KMS. Acesso à chave é restrito; rotação e restauração precisam ser testadas.

## Fases e tarefas

### Fase 0. Setup

#### T-0.1 — Registrar arquitetura e versões

**Descrição:** Verificar compatibilidade, manutenção e licenças das dependências propostas; fixar versões e decisões em ADR.

**Arquivos/pastas prováveis:** `docs/arquitetura/stack.md`, `docs/arquitetura/adr/`.

**Dependências:** Nenhuma.

**Critérios de aceite:**

- [x] Stack e versões exatas registradas, incluindo Node e PostgreSQL.
- [x] Confirmar estratégia de sessões revogáveis, worker e constraints SQL com Prisma.
- [x] Custos/licença da agenda não dependem de recurso premium não contratado.

**Evidência:** `docs/arquitetura/stack.md`, ADR-001 a ADR-004 e `docs/homologacao/diario.md`. Verificação documental concluída; execução técnica em T-0.2/T-0.5.

#### T-0.2 — Preparar projeto e ambiente local

**Descrição:** Criar base Next.js/TypeScript, organização modular, lint, formatação, Compose e variáveis de exemplo.

**Arquivos/pastas prováveis:** `package.json`, `src/`, `infra/compose.yaml`, `.env.example`, `README.md`.

**Dependências:** T-0.1.

**Critérios de aceite:**

- [x] Instalação por lockfile, aplicação, PostgreSQL e emulador S3 local funcionam pelo roteiro; versões seguem a baseline T-0.1.
- [x] Build, typecheck e lint executam sem erros.
- [x] Nenhum segredo real ou dado pessoal está versionado.

**Evidência:** `README.md`, arquivos de setup, lockfiles separados, inventário de dependências e `docs/homologacao/diario.md`. Serviços validados pelo caminho nativo; Compose validado estaticamente, sem execução de containers por ausência de Docker.

#### T-0.3 — Validar regras assistenciais e legais

**Descrição:** Produzir matriz de decisões para profissionais e jurídico: guarda, documentos, assinatura, menores, exclusão, base legal e custódia de autor desligado.

**Arquivos/pastas prováveis:** `docs/regras/`, `docs/homologacao/decisoes.md`.

**Dependências:** T-0.1.

**Critérios de aceite:**

- [x] Cada decisão tem proposta, responsável, estado e impacto.
- [x] Normas vigentes e eventual conflito entre prazos são identificados com fontes oficiais e data.
- [x] Produção clínica fica condicionada à validação humana; rascunhos técnicos podem avançar.

**Evidência:** `docs/homologacao/decisoes.md` (22 decisões), `docs/regras/fontes-normativas.md`, `docs/regras/protecao-e-guarda.md` e `docs/homologacao/cenarios-assistenciais.md`. Preparação documental concluída; propostas e aprovações profissionais permanecem pendentes, sem autorização de produção clínica.

**03/12/2026 — Evidência documental recuperada:** `decisoes.md`, `fontes-normativas.md` e `protecao-e-guarda.md` foram restaurados do commit `3ceb0ab` para o `main`, pois estavam ausentes neste checkout. Os links internos entre os três documentos foram conferidos e resolvem. Aprovações profissionais continuam pendentes.

#### T-0.4 — Definir navegação e linguagem visual

**Descrição:** Planejar menu por perfil, estados de formulário e layouts desktop/mobile antes de desenvolver telas.

**Arquivos/pastas prováveis:** `docs/arquitetura/interface.md`, `src/shared/ui/`, `src/app/`.

**Dependências:** T-0.2.

**Critérios de aceite:**

- [x] Mapa cobre pacientes, agenda, prontuário, financeiro e indicadores por perfil.
- [x] Tokens de cores, tipografia, foco e mensagens em pt-BR definidos.
- [x] Protótipos incluem carregamento, vazio, erro, confirmação e acesso negado.

**Evidência:** `docs/arquitetura/interface.md`, `src/shared/ui/` e protótipo `/prototipo` com opt-in apenas em desenvolvimento. Navegação por cinco perfis, estados de tela e verificação responsiva registrados em `docs/homologacao/diario.md`. Nenhuma permissão real ou persistência de módulo foi implementada.

**03/12/2026 — Verificação e recuperação de evidência:** `docs/arquitetura/interface.md` e o registro histórico da T-0.4 no diário foram recuperados do commit baseline `3ceb0ab` para o `main`, pois estavam ausentes neste checkout. Código conferido: tokens, componentes de estado/diálogo, cinco perfis e bloqueio do protótipo em produção. A suíte `tests/e2e/interface.spec.ts` também foi restaurada e executada: **14/14 aprovados** (7 cenários × desktop/mobile), 1,8 min, em 03/12/2026. `npm run check` aprovado (lint, tipos e Prettier), saída 0.

#### T-0.5 — Preparar infraestrutura de testes e CI

**Descrição:** Configurar testes de domínio, banco real isolado e navegador, sem dados reais; pipeline por PR.

**Arquivos/pastas prováveis:** `tests/`, `vitest.config.*`, `playwright.config.*`, `.github/workflows/`.

**Dependências:** T-0.2.

**Critérios de aceite:**

- [x] Pipeline verifica lint, tipos, build e testes.
- [x] Integração aplica migrations em banco efêmero e limpa somente recursos de teste.
- [x] Fixtures usam relógio controlável e pacientes fictícios.

**Evidência:** `vitest.config.ts`, configurações Playwright, `tests/`, primeira migration técnica e `.github/workflows/ci.yml`. Isolamento, relógio e execução registrados em `docs/arquitetura/testes-e-ci.md` e no diário. CI configurado e validado localmente; execução remota depende de repositório/push, não realizados nesta tarefa.

### Fase 1. Banco, autenticação e permissões

#### T-1.1 — Criar núcleo do esquema e migrations

**Descrição:** Modelar usuários, perfis, profissionais, clínica e tabelas auxiliares básicas; adicionar entidades de outros módulos em tarefas próprias.

**Arquivos/pastas prováveis:** `prisma/schema.prisma`, `prisma/migrations/`, `src/shared/database/`.

**Dependências:** T-0.2.

**Critérios de aceite:**

- [x] Migration sobe em banco vazio com chaves e índices.
- [x] E-mail normalizado é único; conselho e especialidade têm validação.
- [x] Cliente Prisma não vaza para componentes de apresentação.

**Evidência:** `prisma/schema.prisma`, migration `20261031000200_identidade`, cliente de servidor e testes de identidade/fronteira. Modelo e limites em `docs/arquitetura/modelo-identidade.md`; execução no diário.

#### T-1.2 — Implementar autenticação e revogação

**Descrição:** Adicionar login por credenciais, senha Argon2id, logout e sessão persistida/revogável; validar estratégia suportada pela versão fixada do Auth.js.

**Arquivos/pastas prováveis:** `src/shared/auth/`, `src/app/login/`, `src/app/api/auth/`.

**Dependências:** T-1.1, T-0.5.

**Critérios de aceite:**

- [x] Cookies HttpOnly, Secure em produção e SameSite adequado; proteção CSRF.
- [x] Erros não revelam existência de conta; tentativas limitadas.
- [x] Desativar usuário ou trocar senha revoga sessões existentes.

**Evidência:** migration `20261031000300_autenticacao`, `src/shared/auth/`, telas `/login` e `/acesso`, testes de serviço e navegador. Estratégia, configuração, limites e QA em `docs/arquitetura/autenticacao.md`; resultados no diário. Nenhuma conta administrativa criada.

#### T-1.3 — Gerir usuários e recuperar acesso

**Descrição:** Criar convite ou provisionamento seguro, perfis, desativação e recuperação por token de uso único; transporte local de e-mail só em desenvolvimento.

**Arquivos/pastas prováveis:** `src/modules/identidade/`, `src/workers/`, `docs/operacao/`.

**Dependências:** T-1.2.

**Critérios de aceite:**

- [x] Somente admin gerencia perfis, sem autoelevação via payload.
- [x] Token expira, é armazenado por hash e invalidado após uso.
- [x] Não há senha administrativa padrão nem usuário privilegiado criado silenciosamente.

**Evidência:** migration `20261031000400_gestao_acesso`, serviços de identidade, APIs, `/equipe`, `/recuperar-acesso`, `/definir-senha` e CLI explícita de primeiro administrador. Critérios, operação e QA em `docs/operacao/usuarios-e-acesso.md`; testes e limites no diário. Contas fictícias para a prévia foram criadas somente em banco isolado, por solicitação explícita, sem alterar o banco de desenvolvimento.

#### T-1.4 — Centralizar autorização por ação e recurso

**Descrição:** Implementar matriz com RBAC, vínculo assistencial e autoria; definir DTOs restritos e testes de acesso direto.

**Arquivos/pastas prováveis:** `src/shared/auth/policies/`, `tests/unit/permissoes/`, `tests/integration/`.

**Dependências:** T-1.1, T-1.2, T-0.3.

**Critérios de aceite:**

- [x] Perfis admin, recepção, psicólogo, fisioterapeuta e financeiro cobertos por testes positivos e negativos.
- [x] Escopo é aplicado no servidor em leitura, escrita, listagem e exportação.
- [x] Admin e psicólogo não autor são negados em NotaPrivada, inclusive com perfis acumulados.

**Evidência:** `src/shared/auth/policies/`, integração na gestão de usuários, APIs de detalhe/exportação e testes de matriz, integração PostgreSQL e HTTP. Contratos dos futuros repositórios clínicos e limites em `docs/arquitetura/autorizacao.md`; resultados no diário. Fixtures clínicas TEMP são revertidas e não constituem módulos clínicos de produção.

#### T-1.5 — Criar criptografia e auditoria centrais

**Descrição:** Definir envelope criptográfico, gerenciamento de chaves, eventos de leitura/edição e trilha protegida contra alterações ordinárias.

**Arquivos/pastas prováveis:** `src/shared/crypto/`, `src/shared/audit/`, `prisma/migrations/`, `tests/integration/`.

**Dependências:** T-1.1, T-1.4.

**Critérios de aceite:**

- [x] Cifra autenticada usa nonce único, keyId e contexto de registro; adulteração falha.
- [x] Testes cobrem chave ausente, rotação e ausência de texto clínico em logs.
- [x] Falha de auditoria bloqueia leitura clínica e eventos não podem ser editados pelo usuário comum.

**Evidência:** `src/shared/crypto/`, `src/shared/audit/`, migration `20261031000500_criptografia_auditoria` e testes unitários/PostgreSQL. Reserva de nonce e evento confirmam junto com a edição; leitura só libera texto após confirmar auditoria. Configuração, rotação e limites em `docs/arquitetura/criptografia-auditoria.md`; resultados no diário. Sem tabelas clínicas de produção ou chave clínica padrão.

#### T-1.6 — Preparar storage privado e anexos

**Descrição:** Criar serviço de upload com quarentena, validação real de tipo/tamanho, varredura e download autorizado.

**Arquivos/pastas prováveis:** `src/shared/storage/`, `src/workers/`, `prisma/migrations/`.

**Dependências:** T-1.4, T-1.5.

**Critérios de aceite:**

- [x] Apenas PDF/JPEG/PNG inicialmente, até 10 MB configuráveis; arquivo inválido é rejeitado.
- [x] Sem bucket público; download usa autorização e validade curta ou proxy protegido.
- [x] Objeto em quarentena não é baixável; nome original nunca define caminho de storage.

**Evidência:** `src/shared/storage/`, worker/CLI de varredura, migration `20261031000600_anexos_privados` e testes PostgreSQL/S3/protocolo ClamAV. Download herda escopo clínico, revalida após I/O e confirma auditoria; quarentena nunca libera bytes. Configuração e limites em `docs/arquitetura/storage-anexos.md`; resultados no diário. Provedor/scanner reais, operação e interface dependem das fases respectivas.

#### T-1.7 — Criar seeds fictícios e bootstrap

**Descrição:** Disponibilizar massa local por perfil, profissionais e salas; criar administrador inicial por comando seguro separado.

**Arquivos/pastas prováveis:** `prisma/seed/`, `scripts/`, `docs/operacao/bootstrap.md`.

**Dependências:** T-1.3, T-1.4.

**Critérios de aceite:**

- [x] Seed é idempotente e recusa produção sem mecanismo explícito documentado.
- [x] Contas e dados são claramente fictícios; credencial vem de variável ou prompt seguro.
- [x] Bootstrap não sobrescreve senhas existentes.

**Evidência:** `prisma/seed/`, migration `20261031000700_seed_e_salas`, comando `db:seed` e testes de concorrência, preservação e CLI em PostgreSQL efêmero. Seed cria somente contas não administrativas; primeiro admin continua no provisionamento explícito existente. Roteiro em `docs/operacao/bootstrap.md`; resultados no diário. Banco local e prévia não foram populados nesta tarefa.

### Fase 2. Pacientes

#### T-2.1 — Cadastrar e localizar pacientes

**Descrição:** Adicionar dados pessoais, contatos, endereço, nome social e listagem paginada com busca administrativa.

**Arquivos/pastas prováveis:** `src/modules/pacientes/`, `prisma/migrations/`.

**Dependências:** T-1.4, T-0.4.

**Critérios de aceite:**

- [x] CPF opcional validado quando informado; potencial duplicidade é sinalizada.
- [x] Busca e detalhe respeitam escopo por perfil e retornam somente campos permitidos.
- [x] Arquivamento preserva vínculos clínicos e financeiros.

**Evidência:** módulo `src/modules/pacientes/`, tela `/pacientes`, APIs protegidas e migration `20261101000100_pacientes`. Testes de CPF, concorrência/duplicidade, escopo, paginação, versão e arquivamento com referências preservadas; navegador em desktop/mobile. Operação e QA em `docs/operacao/pacientes.md` e diário. Gestão de vínculos/consentimento continua em T-2.3; não houve população do banco local.

#### T-2.2 — Registrar responsáveis e emergência

**Descrição:** Adicionar múltiplos contatos, responsável legal e convênio/plano opcionais.

**Arquivos/pastas prováveis:** `src/modules/pacientes/`, `prisma/migrations/`.

**Dependências:** T-2.1, T-1.6.

**Critérios de aceite:**

- [x] Cadastro de menor exige responsável conforme regra validada e permite casos excepcionais justificados.
- [x] Contato de emergência não recebe automaticamente poderes de responsável legal.
- [x] Plano registra matrícula e validade sem iniciar faturamento TISS.

**Estado:** implementação concluída e regras funcionais D-11 aprovadas expressamente pelo usuário em 15/11/2026, nesta conversa ("aprovado"). T-2.2 encerrada no escopo funcional. O registro atribui o aceite ao usuário; não presume parecer independente de RTs/jurídico ou autorização geral de produção. Detalhes em `docs/operacao/responsaveis-e-contatos.md`.

#### T-2.3 — Vincular profissionais e registrar consentimento

**Descrição:** Controlar início/fim do vínculo e evidências versionadas de consentimento, recusa e revogação.

**Arquivos/pastas prováveis:** `src/modules/pacientes/`, `src/shared/auth/policies/`, `prisma/migrations/`.

**Dependências:** T-2.1, T-1.5, T-0.3.

**Critérios de aceite:**

- [x] Paciente pode ter vários profissionais, com histórico de vigência.
- [x] Revogação não apaga histórico nem é interpretada como exclusão de obrigação legal.
- [x] Alteração de vínculo invalida permissões em novas requisições.

**Evidência:** migration `20261102000100_vinculos_consentimento`, aplicação/API e seção real de vínculos/consentimentos em `/pacientes`. Histórico de vigência, término com motivo, reavaliação de escopo na mesma sessão, decisões por finalidade e cadeia de revogação preservada. Operação e limites em `docs/operacao/vinculos-e-consentimentos.md`; resultados no diário. Implementação técnica não homologa os termos ou as bases legais: D-02/D-03 permanecem pendentes; D-11 recebeu aceite funcional do usuário em 15/11/2026, sem presumir parecer profissional independente para produção clínica.

#### T-2.4 — Organizar anexos e histórico administrativo

**Descrição:** Exibir anexos por classificação e preparar histórico cronológico alimentado pelos módulos de agenda e financeiro.

**Arquivos/pastas prováveis:** `src/modules/pacientes/`, `src/shared/storage/`.

**Dependências:** T-2.2, T-2.3.

**Critérios de aceite:**

- [x] Anexo clínico não fica acessível à recepção ou admin por ser exibido no cadastro.
- [x] Acesso/download é auditado segundo classificação.
- [x] Histórico inicialmente vazio tem estado útil; não depende de sessões fictícias no produto.

**Evidência:** seção real de anexos/histórico em `/pacientes`, três rotas GET protegidas, leitura de metadados e download herdando escopo do pai clínico/auditoria da T-1.6. Migration `20261102000200_historico_paciente` e contrato interno transacional/idempotente preparam eventos de agenda/financeiro sem criar sessões fictícias. Consulta atual mostra eventos reais do cadastro; inclusão pelo prontuário segue na fase 4. Operação e limites em `docs/operacao/anexos-e-historico.md`; verificação no diário.

### Fase 3. Agendamento com recorrência

#### T-3.1 — Cadastrar serviços, salas e disponibilidade

**Descrição:** Adicionar duração padrão, modalidade, salas e janelas de trabalho/exceções de profissionais.

**Arquivos/pastas prováveis:** `src/modules/agenda/`, `prisma/migrations/`.

**Dependências:** T-1.4, T-2.3.

**Critérios de aceite:**

- [x] Sala/serviço inativo não é escolhido para nova sessão.
- [x] Horário fora de disponibilidade exige permissão e motivo.
- [x] Alteração cadastral não modifica sessões existentes.

**Evidência:** migration `20261102000300_configuracao_agenda`, tela `/agenda/configuracao`, APIs protegidas e contrato interno `prepararDadosSessao`. Seleção valida inativos/modalidade/disponibilidade e vínculo assistencial, sem cruzar especialidade do serviço com registro do conselho; exceção exige admin/motivo; snapshot e sessão de fixture preservados após edição. Criação/reserva reais serão integradas em T-3.2/T-3.3. Operação/suposições em `docs/operacao/configuracao-agenda.md`; resultados no diário. Prévia isolada atualizada com credenciais/cadastros preservados.

#### T-3.2 — Garantir reservas sem conflito no banco

**Descrição:** Criar reserva comum para profissional, sala e paciente, intervalos e bloqueios; tratar conflitos com mensagem de domínio.

**Arquivos/pastas prováveis:** `src/modules/agenda/domain/`, `src/modules/agenda/infrastructure/`, `prisma/migrations/`, `tests/integration/`.

**Dependências:** T-3.1, T-0.5.

**Critérios de aceite:**

- [x] Duas transações simultâneas para mesmo recurso permitem somente uma reserva.
- [x] Conflitos sessão/sessão, sessão/bloqueio e bloqueio/bloqueio são cobertos.
- [x] Horários adjacentes passam; fim anterior/igual ao início é rejeitado; rollback não deixa reserva órfã.

**Evidência:** migration `20261102000400_reservas_sem_conflito`, núcleo transacional `application/reservas.ts` e infraestrutura PostgreSQL com exclusão GiST, FK composta e validação deferred do conjunto. Duas conexões reais comprovam exclusão para profissional/sala/paciente; testes incluem bloqueios, adjacência, microssegundos, liberação e rollback da origem. Não há nova tela/rota de agendamento nesta etapa. Contrato/limites em `docs/operacao/reservas-da-agenda.md`; resultados no diário.

#### T-3.3 — Agendar sessão avulsa e teleatendimento

**Descrição:** Criar sessão com paciente, profissional, serviço, modalidade e reservas na mesma transação.

**Arquivos/pastas prováveis:** `src/modules/agenda/application/`, `src/modules/agenda/ui/`.

**Dependências:** T-3.2.

**Critérios de aceite:**

- [x] Presencial exige sala conforme regra; online exige HTTPS e não reserva sala.
- [x] Inativo ou sem vínculo elegível é rejeitado com orientação.
- [x] URL de teleatendimento só é entregue a perfis autorizados e nunca aparece em relatório financeiro.

**Evidência:** migration `20261104000100_sessoes_avulsas`, caso de uso `application/sessoes.ts`, formulário `/agenda/nova` e APIs privadas. Sessão, reservas, auditoria e histórico são atômicos; reenvios são idempotentes. Link HTTPS cifrado só é recuperado pelo profissional responsável com perfil/habilitação/vínculo válidos; a projeção financeira não contém URL. Testes de concorrência, rollback, permissões, fuso e fluxo responsivo aprovados. Guia em `docs/operacao/agendamento-avulso.md`; evidências e limites no diário.

#### T-3.4 — Construir agenda diária e semanal responsiva

**Descrição:** Adicionar filtros por profissional, sala, modalidade e status, carregando apenas intervalo visível.

**Arquivos/pastas prováveis:** `src/modules/agenda/ui/`, `src/app/agenda/`.

**Dependências:** T-3.3, T-0.4.

**Critérios de aceite:**

- [x] Desktop tem dia/semana; mobile tem lista diária e navegação por data.
- [x] Criação e edição funcionam por teclado; cor não é único indicador de status.
- [x] Filtro de profissional não permite consultar agenda fora do escopo.

**Estado:** concluída tecnicamente em 05/11/2026, incluindo a edição real por teclado integrada à T-3.7. A consulta usa listas semânticas/grade CSS conforme ADR-005, sem grade vertical por hora ou arrastar.

##### T-3.4.1 — Consultar o intervalo com autorização

**Descrição:** Calcular dia/semana no fuso clínico, filtrar sessões no servidor e paginar a projeção administrativa.

**Arquivos/pastas:** `src/modules/agenda/domain/calendario.ts`, `application/calendario.ts`, `infrastructure/calendario-http.ts`, `src/app/api/agenda/calendario/`.

**Dependências:** T-3.3.

**Critérios de aceite:**

- [x] Intervalo civil semiaberto respeita meia-noite e mudança de offset; somente o período solicitado é consultado.
- [x] Filtros não ampliam escopo e nomes de pacientes sem vínculo atual permanecem restritos; nenhum link ou conteúdo clínico integra a resposta.
- [x] Paginação de 100 sessões possui cursor estável e continuação explícita, comprovada com 101 registros.

##### T-3.4.2 — Exibir a consulta responsiva e acessível

**Descrição:** Mostrar dia/semana no desktop e lista diária no celular, com navegação, filtros, detalhes e acesso ao formulário existente.

**Arquivos/pastas:** `src/app/agenda/`, `src/app/acesso/page.tsx`, `tests/e2e/agenda-sessoes.spec.ts`.

**Dependências:** T-3.4.1, T-0.4.

**Critérios de aceite:**

- [x] Datas, modo de visualização e filtros atualizam dados reais; erros permitem recuperar a consulta.
- [x] Sessões abrem detalhes por teclado, Escape devolve foco e o acesso à criação funciona; status sempre possui texto.
- [x] Filtros adicionais recolhem no celular; rótulos e larguras dos campos desktop são verificados; telas de 320 a 1440px não transbordam.

##### T-3.4.3 — Integrar edição real por teclado

**Descrição:** Conectar detalhes/formulário às operações de alteração autorizadas após a implementação da máquina de estados. Integração executada em conjunto com T-3.7.

**Arquivos/pastas prováveis:** `src/app/agenda/`, `src/modules/agenda/application/`, `tests/e2e/agenda-sessoes.spec.ts`.

**Dependências:** T-3.7, T-3.4.2.

**Critérios de aceite:**

- [x] Edição/remarcação real é acessível por teclado e persiste por meio das regras transacionais e permissões de T-3.7.
- [x] Cancelar edição preserva a sessão, salvar atualiza o intervalo visível e falhas de conflito/versão têm retorno recuperável.

**Evidência da consulta:** guia `docs/operacao/consulta-da-agenda.md`, ADR-005, testes de sessão/calendário e capturas `.local/calendario-*.png`. O aceite de criação/edição por teclado foi fechado em 05/11/2026: confirmação, descarte, conflito recuperável, remarcação/cancelamento e atualização da agenda foram verificados em desktop e celular. Resultados e limites no diário.

#### T-3.5 — Gerar séries recorrentes com prévia

**Descrição:** Validar regra semanal e materializar lote com identificador de ocorrência original e prévia de conflitos.

**Arquivos/pastas prováveis:** `src/modules/agenda/domain/recorrencia/`, `prisma/migrations/`, `tests/unit/recorrencia/`.

**Dependências:** T-3.2, T-3.3.

**Critérios de aceite:**

- [x] Toda terça às 14h mantém horário local e respeita término/limites.
- [x] Testes cobrem virada de mês/ano, ano bissexto e fuso com mudança de offset.
- [x] Criação é atômica: qualquer conflito impede o lote inteiro e informa datas; repetição da requisição não duplica.

**Evidência (05/11/2026):** porta semanal com rrule 2.8.1, migration `20261105000200_series_recorrentes`, prévia privada e materialização transacional com idempotência, cópias cadastrais e reservas GiST. Formulário em `/agenda/nova` inclui série, prévia por data e confirmação. Suíte completa com 832 testes aprovada; oito cenários de navegador e repetição dos dois cenários de recorrência após revisão visual aprovados; build, check e três testes de produção aprovados. Guia em `docs/operacao/series-recorrentes.md`; detalhes e limitações no diário.

#### T-3.6 — Tratar exceções e alterações futuras da série

**Descrição:** Permitir cancelar uma data, remarcar ocorrência e editar esta e próximas por série sucessora.

**Arquivos/pastas prováveis:** `src/modules/agenda/application/`, `src/modules/agenda/ui/`, `tests/integration/`.

**Dependências:** T-3.5.

**Critérios de aceite:**

- [x] Regenerar não recria ocorrência cancelada nem desfaz exceção.
- [x] Sessões passadas/finalizadas ficam intactas; prévia lista afetadas e exceções preservadas.
- [x] Erro em qualquer reserva reverte toda alteração do lote.

**Estado (05/11/2026):** concluída tecnicamente. Migration `20261105000300_sucessao_series`, linhagem imutável e posições preservadas; comando atômico/idempotente com bloqueio da série e sessões, comparação da prévia/versões e remarcações compostas. Editor em `/agenda/series/:id`, acessível pelos detalhes da sessão e pela criação da série. Cancelamentos, remarcações e registros passados/finalizados ficam intactos em sucessões e reenvios. Suíte completa final: 858 testes aprovados; teste adicional de falha intermediária de reserva aprovado. Dez cenários de navegador verificados (oito anteriores e dois novos após correção do seletor), check/build e três cenários de produção aprovados. Guia em `docs/operacao/series-recorrentes.md`; evidências e limitações no diário. Cada série tem uma sucessora; alterações posteriores em lote partem da versão mais recente.

##### T-3.6.1 — Validar preservação de exceções individuais

**Descrição:** Comprovar que cancelar uma ocorrência e remarcar outra mantém identidade e reservas corretas ao repetir a materialização.

**Arquivos/pastas prováveis:** `tests/integration/agenda-sessoes.test.ts`.

**Dependências:** T-3.5, T-3.7.

**Critérios de aceite:**

- [x] Reenvio não recria cancelamento, não desfaz remarcação nem duplica a série.
- [x] Remarcação conflitante preserva sessões e reservas originais.

##### T-3.6.2 — Planejar sucessão preservando posições e exceções

**Descrição:** Calcular esta e próximas sem alterar sessões passadas/finalizadas e sem compactar posições canceladas ou remarcadas.

**Arquivos/pastas prováveis:** `src/modules/agenda/domain/recorrencia/sucessao.ts`, `tests/unit/agenda-sucessao.test.ts`.

**Dependências:** T-3.6.1.

**Critérios de aceite:**

- [x] Plano separa alterações e preservações, com identidade proposta para carregar as exceções à sucessora.
- [x] Corte inválido, duplicidades, término insuficiente, destino passado e lote vazio são recusados; nove testes aprovados.

##### T-3.6.3 — Conferir e efetivar sucessora em lote

**Descrição:** Usar o plano em prévia autorizada e, depois, gravar série sucessora, posições preservadas, trilha e substitutas em uma transação, com confirmação pela interface.

**Arquivos/pastas prováveis:** `src/modules/agenda/application/previa-sucessao.ts`, `prisma/migrations/`, `src/app/agenda/`.

**Dependências:** T-3.6.2.

**Critérios de aceite:**

- [x] Prévia revalida vínculo, habilitação, disponibilidade e conflitos; não ignora reservas de exceções preservadas.
- [x] Confirmação compara versões e prévia, libera o conjunto elegível e grava sucessora/exceções/reservas de forma atômica e idempotente.
- [x] Interface permite revisar afetadas/preservadas e confirma somente o lote exibido; falha não altera o lote original.

#### T-3.7 — Controlar status, remarcação e conclusão

**Descrição:** Implementar máquina de estados, trilha e evento de conclusão com outbox; cobrar será responsabilidade de T-5.5.

**Arquivos/pastas prováveis:** `src/modules/agenda/domain/`, `src/modules/agenda/application/`, `prisma/migrations/`.

**Dependências:** T-3.3, T-1.5.

**Critérios de aceite:**

- [x] Todos os status requeridos aparecem com transições e motivos conforme regras.
- [x] Remarcação liga original/substituta e libera reserva original atomicamente.
- [x] Conclusão duplicada não duplica evento; correção de terminal exige permissão e justificativa.

**Evidência:** migration `20261105000100_estados_sessoes`, domínio `estados.ts`, operações transacionais `application/operacoes.ts` e GET/PATCH privado de operação. Trilha, versão e repetição protegem alterações; remarcação cria substituta com reservas atômicas e recifra o link online; correções finais exigem admin/motivo e produzem eventos corretivos sem duplicar a conclusão original. Sem cobrança nesta tarefa. Guia em `docs/operacao/status-e-remarcacao.md`; testes e capturas no diário.

#### T-3.8 — Gerir bloqueios e lista de espera

**Descrição:** Criar bloqueios por período e lista com preferências, prioridade e conversão manual para sessão.

**Arquivos/pastas prováveis:** `src/modules/agenda/`, `prisma/migrations/`.

**Dependências:** T-3.2, T-3.4.

**Critérios de aceite:**

- [x] Bloqueio conflitante não cancela sessão existente silenciosamente.
- [x] Converter espera valida conflito novamente e vincula sessão criada.
- [x] Status e prioridade da espera têm histórico e respeitam escopo.

**Evidência (05/11/2026):** migration `20261105000400_bloqueios_espera`; casos de uso transacionais de bloqueio/liberação, espera/alteração e conversão, com idempotência, versões, autorização atual e trilhas imutáveis. Página `/agenda/apoio`, ligação na agenda e exibição separada de bloqueios ativos; prioridades/preferências e histórico por entrada, conversão manual com conflito revalidado e sessão vinculada. Suíte completa com 880 testes e caso adicional de espera expirada aprovados; fluxo desktop/mobile aprovado antes e depois da revisão visual, nove testes unitários revalidados, check/build e três cenários de produção aprovados. Guia em `docs/operacao/bloqueios-e-espera.md` e evidências no diário.

#### T-3.9 — Exibir histórico e validar agenda integrada

**Descrição:** Conectar sessões ao paciente e testar cenários completos de agenda e recorrência.

**Arquivos/pastas prováveis:** `src/modules/pacientes/ui/`, `tests/integration/agenda/`, `tests/e2e/agenda/`.

**Dependências:** T-3.4, T-3.6, T-3.7, T-3.8, T-2.4.

**Critérios de aceite:**

- [x] Histórico mostra sessões originais/substitutas sem inflar comparecimentos.
- [x] Testes de concorrência usam conexões independentes e banco real.
- [x] E2E cobre criar série, cancelar data, remarcar outra e visualizar em mobile.

**Evidência (05/11/2026):** histórico administrativo associa eventos às sessões autorizadas e apresenta original/substituta; resumo calcula estados atuais sem contar eventos repetidos como presenças. Integração confirma correções de presença, escopo/vínculo e conexões PostgreSQL simultâneas com identificadores distintos. Suíte completa: 884 testes em 37 arquivos; fluxo integrado desktop/mobile aprovado, incluindo expansão por teclado. Check, build isolado e três cenários de produção aprovados. Guia em `docs/operacao/historico-sessoes.md` e evidências no diário. Fase 3 concluída tecnicamente; validações humanas pendentes não são substituídas pelos testes.

### Fase 4. Prontuário

#### T-4.1 — Criar prontuário e linha do tempo restrita

**Descrição:** Separar dados administrativos de registros por especialidade; centralizar leitura auditada.

**Arquivos/pastas prováveis:** `src/modules/prontuario/`, `prisma/migrations/`.

**Dependências:** T-1.5, T-2.3, T-3.7.

**Critérios de aceite:**

- [x] Prontuário só aparece para profissional autorizado e vinculado.
- [x] Timeline retorna metadados permitidos sem conteúdo de outra especialidade.
- [x] Admin, recepção e financeiro falham também via endpoint direto.

**Evidência (05/11/2026):** migration `20261105000500_prontuario_restrito`, abertura idempotente e leitura/listagem transacionais e auditadas em `/api/prontuario`. Página `/prontuario` com seletor clínico que mantém vínculo mesmo em perfis acumulados; psicologia por autor e fisioterapia conforme capacidade clínica vinculada. Suíte completa com 897 testes em 38 arquivos, quatro cenários desktop/mobile e check/build/três cenários de produção aprovados. Conteúdo clínico e notas privadas não são retornados pela linha do tempo. Guia em `docs/operacao/prontuario-restrito.md` e evidências no diário; leitor de tela manual e homologações profissionais permanecem pendentes.

#### T-4.2 — Registrar avaliação fisioterapêutica

**Descrição:** Adicionar queixa, história, avaliação funcional, objetivos e EVA com payload cifrado.

**Arquivos/pastas prováveis:** `src/modules/prontuario/domain/fisioterapia/`, `src/modules/prontuario/ui/`.

**Dependências:** T-4.1.

**Critérios de aceite:**

- [x] EVA aceita 0–10 e ausência justificada, sem converter ausência em zero.
- [x] Rascunho, finalização e adendo preservam autoria e versão.
- [x] Conteúdo armazenado não é legível em consulta direta ao banco.

**Evidência (05/11/2026):** avaliação integrada ao prontuário de fisioterapia em `/prontuario`, com conteúdo cifrado, rascunho versionado, revisão/finalização e adendo imutável por autor. Migration `20261105000600_avaliacao_fisioterapia`; autorização atual, nonce persistido, auditoria e eventos transacionais. Suíte completa com 933 testes em 40 arquivos, oito cenários desktop/mobile, check, build isolado e três cenários de produção aprovados. Conflito preserva campos e situação da EVA; transporte clínico de 32 KiB mantém os demais endpoints em 8 KiB. Guia em `docs/operacao/avaliacao-fisioterapia.md` e evidências no diário. Homologação clínica/normativa e leitor de tela manual permanecem pendentes.

##### T-4.2.1 — Validar contrato da avaliação e EVA

**Descrição:** Definir formato versionado do conteúdo, diferenciar rascunho de avaliação final e representar ausência da EVA com justificativa explícita.

**Arquivos/pastas prováveis:** `src/modules/prontuario/domain/fisioterapia/avaliacao.ts`, `tests/unit/avaliacao-fisioterapia.test.ts`.

**Dependências:** T-0.2, T-0.3. A integração clínica depende de T-4.1.

**Critérios de aceite:**

- [x] EVA preserva zero informado e rejeita valores fora de 0–10, frações e coerções.
- [x] Ausência justificada não ganha valor zero; rascunho incompleto não passa na finalização.
- [x] Conteúdo e adendo têm contratos separados, limites UTF-8 e rejeição de campos de autoridade.

**Evidência (05/11/2026):** 22 testes unitários aprovados em `.local/avaliacao-contrato.log`. O contrato foi integrado ao ciclo clínico nas subtarefas seguintes.

##### T-4.2.2 — Persistir ciclo clínico cifrado da avaliação

**Descrição:** Criar avaliação vinculada ao prontuário fisioterapêutico, leitura auditada, edição de rascunho com versão, finalização imutável e adendo separado; integrar eventos na linha do tempo na mesma transação.

**Arquivos/pastas prováveis:** `prisma/migrations/`, `src/modules/prontuario/application/`, `src/modules/prontuario/infrastructure/`, `tests/integration/prontuario/`.

**Dependências:** T-4.1, T-4.2.1, T-1.5.

**Critérios de aceite:**

- [x] Identidade/autoria/paciente são atribuídos pelo servidor; escrita exige autor habilitado e vínculo atual.
- [x] Cifra usa contexto do registro e nonce persistido; auditoria e timeline falham junto com a transação.
- [x] Edição concorrente é recusada; finalizado não pode ser sobrescrito, somente complementado por adendo.
- [x] Transporte clínico tem limite explícito compatível com 24 KiB de conteúdo, sem relaxar os endpoints administrativos.

##### T-4.2.3 — Disponibilizar editor e verificar ciclo no navegador

**Descrição:** Acrescentar formulário clínico ao prontuário de fisioterapia, com rascunho/finalização/adendo, mensagens por campo, preservação do texto em erro e histórico auditado.

**Arquivos/pastas prováveis:** `src/app/prontuario/`, `tests/e2e/prontuario.spec.ts`, `docs/operacao/`.

**Dependências:** T-4.2.2.

**Critérios de aceite:**

- [x] Desktop/mobile permitem salvar, reler, finalizar e complementar com autoria/estado visíveis.
- [x] Rejeição por versão preserva os campos e exige atualização explícita antes de reenviar.
- [x] Testes confirmam cifra em banco, falha de auditoria e negação por perfis/vínculos indevidos.

#### T-4.3 — Registrar evolução, plano e exercícios

**Descrição:** Associar evolução à sessão, manter plano de tratamento e prescrição de exercícios versionados.

**Arquivos/pastas prováveis:** `src/modules/prontuario/`, `tests/integration/prontuario/`.

**Dependências:** T-4.2.

**Critérios de aceite:**

- [x] Evolução referencia sessão/paciente compatíveis e profissional autorizado.
- [x] Plano e exercícios têm orientação, frequência e vigência.
- [x] Edição concorrente não sobrescreve versão; finalizado aceita somente adendo.

**Evidência (05/11/2026):** migration `20261105000700_acompanhamento_fisioterapia`; evolução com sessão compatível/comparecida/iniciada, referência imutável e unicidade por sessão. Plano e exercícios com orientação/frequência/vigência dentro do conteúdo cifrado, rascunho versionado e finalização/adendo pelo ciclo clínico comum. Especialidade histórica respeita snapshot da sessão. Suíte completa com 956 testes em 42 arquivos, reforço focal da imutabilidade de associação aprovado, dez cenários desktop/mobile, check, build e três cenários de produção aprovados. Formulários e descarte conferidos na prévia em sete larguras; confirmação de datas em formato brasileiro. Guia em `docs/operacao/acompanhamento-fisioterapia.md` e evidências no diário; validações clínicas/normativas e leitor de tela manual permanecem pendentes.

#### T-4.4 — Registrar psicologia e notas exclusivamente privadas

**Descrição:** Criar registro psicológico conforme validação e armazenamento separado de NotaPrivada por autor.

**Arquivos/pastas prováveis:** `src/modules/prontuario/domain/psicologia/`, `src/shared/auth/policies/`, `prisma/migrations/`.

**Dependências:** T-4.1, T-0.3.

**Critérios de aceite:**

- [x] Somente psicólogo autor lê/edita rascunho da nota; nem admin nem outro psicólogo conseguem enumerá-la.
- [x] Busca, timeline, relatórios, logs e exportações genéricas não incluem texto nem trechos da nota.
- [x] Registro profissional mínimo não é substituído apenas por notas privadas; política de custódia está documentada.

**Evidência técnica (05/11/2026):** migration `20261105000800_psicologia_privada`; registro profissional e nota em tabelas/cifras separadas, autorização atual por autor/vínculo/habilitação, mínimo profissional obrigatório antes da nota e política de custódia documentada. Suíte completa: 983 testes/44 arquivos. Fluxo de psicologia desktop/mobile aprovado em nova execução estável, incluindo concorrência, finalização/adendo, ausência na timeline e negação ao não autor. Check, build isolado e três testes do artefato de produção aprovados. Prévia local conferida em sete larguras, sem gravar texto clínico. Guias e resultados completos no diário; validação profissional/normativa e leitor de tela manual pendentes.

#### T-4.5 — Emitir documentos clínicos em PDF

**Descrição:** Criar modelos versionados de declaração de comparecimento, atestado e relatório com habilitação por categoria e validação profissional.

**Arquivos/pastas prováveis:** `src/modules/prontuario/application/documentos/`, `src/workers/`, `src/shared/storage/`.

**Dependências:** T-4.3, T-4.4, T-1.6, T-0.3.

**Critérios de aceite:**

- [x] Prévia exige conferência; inclui emitente, conselho, data e campos aprovados.
- [x] Texto livre é escapado e geração não executa conteúdo externo arbitrário.
- [x] PDF privado é versionado, auditado e não incorpora NotaPrivada automaticamente; imagem de assinatura não é apresentada como assinatura digital qualificada.

**Evidência técnica (05/11/2026):** interface real em `/prontuario` para psicologia e fisioterapia, com identificação server-side, versões, prévia/conferência por hash e validação de modelo pelo autor. Migration `20261105001000_emissao_documentos` persiste validação imutável e documento único por prévia, com snapshot/arquivo cifrados, retentativa idempotente, download privado e auditoria antes da entrega. Suite clínica completa com 1.014 testes/45 arquivos; 12 cenários desktop/mobile e reforço focal de isolamento aprovados. Build/produção aprovados; PDF fictício renderizado e inspecionado. Modelos reais, custódia e assinatura continuam sujeitos à homologação D-06/D-14, sem aprovação automática. Guia em `docs/operacao/documentos-clinicos.md` e provas no diário.

#### T-4.6 — Verificar isolamento e ciclo clínico

**Descrição:** Cobrir leituras, anexos, documentos, adendos e desvinculação em testes de permissões.

**Arquivos/pastas prováveis:** `tests/unit/permissoes/`, `tests/integration/prontuario/`, `tests/e2e/prontuario/`.

**Dependências:** T-4.3, T-4.4, T-4.5.

**Critérios de aceite:**

- [x] Matriz inclui todos os perfis, autor/não autor, múltiplos perfis e IDs adulterados.
- [x] Testes verificam auditoria em leitura/edição/download e falha fechada.
- [x] Nenhum conteúdo clínico é enviado em cache público, SSR indevido ou payload administrativo.

**Evidência técnica (05/11/2026):** cobertura consolidada em `docs/seguranca/isolamento-clinico.md`: todos os perfis, autoria, perfis acumulados, IDs/cursors adulterados, adendos, anexos, documentos e revogação. Falha real de auditoria impede conteúdo/download e reverte estado. Navegador reforça ausência de textos clínicos no HTML inicial protegido/no-store e no DOM após fechar; emissão fisioterapêutica não é concedida ao colega leitor. Suíte e produção aprovadas. Trilha específica de tentativas negadas registrada como achado para T-7.4; não se fabrica evento de leitura bem-sucedida. Homologação normativa e revisão de infraestrutura continuam na fase 7.

### Fase 5. Financeiro

#### T-5.1 — Definir preços e regras de repasse

**Descrição:** Cadastrar valores por serviço/profissional e regras por vigência, com precedência explícita.

**Arquivos/pastas prováveis:** `src/modules/financeiro/domain/`, `prisma/migrations/`, `docs/regras/financeiro.md`.

**Dependências:** T-3.1, T-1.4.

**Critérios de aceite:**

- [x] Preço profissional+serviço prevalece sobre preço do serviço.
- [x] Regra efetiva tem snapshot e alteração futura não recalcula passado.
- [x] Regra fixa/percentual, limites e arredondamento têm exemplos aprovados.

**Evidência técnica (06/11/2026):** regras persistentes e sucessoras por vigência, exclusão concorrente no banco, captura interna de snapshots imutáveis, autorização atual, idempotência e auditoria atômica. Interface em `/financeiro/precos` com consulta, cadastro, programação futura e simulação. Suíte integral: 1.054 testes/47 arquivos; navegador: 4/4 desktop/mobile; produção: 3/3; lint, TypeScript/build e formatação aprovados. Exemplos de limites/arredondamento aprovados tecnicamente nos testes, sem presumir aprovação comercial da direção. Regras em `docs/regras/financeiro.md`; evidências e limites no diário.

#### T-5.2 — Criar cobranças e contas a receber

**Descrição:** Modelar itens, vencimentos, desconto autorizado e saldos derivados das alocações de pagamento.

**Arquivos/pastas prováveis:** `src/modules/financeiro/`, `prisma/migrations/`.

**Dependências:** T-5.1, T-2.1.

**Critérios de aceite:**

- [x] Estados em aberto, parcial, pago, vencido e cancelado são coerentes com saldo/data.
- [x] Recepção não altera regra de preço ou concede desconto sem permissão.
- [x] Pagador pode ser responsável; divergências não modificam identidade clínica.

**Subtarefas de execução (sem alterar o denominador de 55 tarefas):**

- **T-5.2a — Contratos e estados derivados:** criar `domain/cobrancas.ts` e testes unitários de saldo, vencimento civil, cancelamento e desconto. Aceite: saldo exato em centavos; hoje não é atraso; dívida parcial vencida é `vencido`, mantendo recebido/saldo; cobrança liquidada é `pago`; cancelamento não mascara recebimentos ativos. Dependência: T-5.1.
- **T-5.2b — Persistência e comandos autorizados:** migration para cobrança/itens, identidade clínica separada do pagador, snapshot do preço no servidor, idempotência, auditoria e concorrência. Aceite: transação não deixa snapshot órfão; apenas admin/financeiro criam ou descontam; responsável deve pertencer ao paciente; valores enviados pelo cliente não substituem preço confiável. Dependências: T-5.2a, T-2.1.
- **T-5.2c — Consulta e interface:** listagem paginada, criação conferida e detalhe com bruto/desconto/líquido/recebido/saldo, vencimento e pagador. Aceite: conflito preserva campos; sem conteúdo clínico; perfis negados também por endpoint; teclado e mobile verificados. Dependência: T-5.2b. Recebimento e estorno continuam em T-5.3; a T-5.2 principal só encerra após todas as subtarefas e verificações.

**Execução de T-5.2c:** c1: preparar razão de recebíveis e cancelamento compensatório, com consulta de saldo real; c2: busca financeira mínima de pacientes/responsáveis e projeção autorizada; c3: interface de conferência, emissão, listagem, detalhe e cancelamento, com testes de concorrência e navegador. A base SQL de pagamentos/alocações/estornos de T-5.3a é antecipada explicitamente para que a consulta não use recebido fictício; endpoints e formulários de pagamento permanecem em T-5.3. Dependência técnica dessa base: T-5.2a/b, sem exigir que a interface esteja pronta. Sem alterar o denominador das 55 tarefas.

**Evidência técnica (06/11/2026):** T-5.2a/b/c concluídas. Tela em `/financeiro/cobrancas` integrada a Minha conta, com emissão conferida, busca financeira mínima, pagador validado, preços imutáveis, rascunho protegido, reenvio idempotente após resposta perdida, lista/detalhe de saldos reais e cancelamento compensatório auditado. Migration `20261106000300_razao_recebiveis` e testes garantem alocações/estornos preservados e concorrência serializada. Suíte: 1.108 testes/49 arquivos; navegador: 10/10, mais 2/2 de autorização de página/opções; produção: 3/3; build e `npm run check` aprovados. Capturas desktop/mobile e sete larguras verificadas; auditorias estáticas sem alertas. Migração aplicada somente à prévia marcada, com usuários/pacientes e acessos preservados. Limites e homologações humanas continuam registrados; recebimento/estorno por endpoint/formulário permanece em T-5.3. Guias em `docs/operacao/cobrancas.md` e `docs/regras/financeiro.md`; evidências no diário.

#### T-5.3 — Registrar pagamentos parciais e estornos

**Descrição:** Adicionar pagamento por método, alocação em cobranças, recibo lógico e estorno compensatório.

**Arquivos/pastas prováveis:** `src/modules/financeiro/application/`, `tests/integration/financeiro/`.

**Dependências:** T-5.2.

**Critérios de aceite:**

- [x] Pix/cartão/dinheiro/convênio podem compor pagamento parcial ou múltiplo.
- [x] Alocação não excede saldo nem pagamento; excesso exige fluxo explícito, sem crédito oculto.
- [x] Repetição de requisição não duplica recebimento; estorno recalcula saldo e preserva original.

**Subtarefas de execução:** T-5.3a: contratos de pagamento/estorno, recibo lógico automático e auditoria transacional; T-5.3b: consultas/projeções mínimas e API com política de recebimento, estorno somente financeiro/admin; T-5.3c: tela de registro, conferência, alocação múltipla, histórico e estorno integral, com testes de concorrência/reenvio/perfis e navegador. Dependência da base SQL: T-5.2, já validada. A tarefa principal só encerra ao concluir as três partes. Sem alterar as 55 tarefas principais.

**Evidência técnica (06/11/2026):** T-5.3a/b/c concluídas. Em `/financeiro/recebimentos`, recepção/admin/financeiro registram pagamentos parciais e alocações explícitas; estorno integral é restrito a admin/financeiro. Recibo lógico único e imutável, preservado após estorno; sem PDF fiscal/reembolso nesta etapa. Migration `20261106000400_recibos_pagamentos`, auditoria atômica, idempotência e proteção contra concorrência/saldo excedido. Suíte integral aprovada: 1.124 testes/50 arquivos; navegador: 8/8 desktop/mobile; produção: 3/3; build, standalone e check aprovados com exit 0 registrado. Guia em `docs/operacao/recebimentos.md` e regras em `docs/regras/financeiro.md`. Prévia retomada com banco, pacientes, contas e chave clínica originais; login e tela conferidos sem lançar pagamento real. Homologação comercial/normativa continua pendente; estorno parcial do mesmo pagamento requer evolução explícita do contrato.

#### T-5.4 — Vender pacotes e controlar razão de saldo

**Descrição:** Criar pacote, cobrança da venda, crédito após pagamento conforme política e reserva/consumo/devolução.

**Arquivos/pastas prováveis:** `src/modules/financeiro/domain/pacotes/`, `prisma/migrations/`, `tests/integration/pacotes/`.

**Dependências:** T-5.3, T-3.7.

**Critérios de aceite:**

- [x] Pacote de 10 permite dez consumos elegíveis; duas reservas concorrentes no último saldo não passam juntas.
- [x] Vencimento, cancelamento, reserva liberada e sessão remarcada têm comportamento documentado/testado.
- [x] Venda/uso não geram duas cobranças da mesma sessão; estorno de pacote usado exige ajuste aprovado.

**Subtarefas de execução:** T-5.4a: contratos puros de saldo/validade/escopo; T-5.4b: venda, snapshot unitário/quantidade, cobrança e ativação por quitação; T-5.4c: razão persistente com lock/idempotência/auditoria e compensações; T-5.4d: API/interface e integração com reserva/remarcação, com testes no banco e navegador. As subdivisões não alteram as 55 tarefas principais.

**Andamento técnico:** T-5.4a iniciada: crédito único, reservas, consumo, liberação, devolução, validade civil e bloqueio de cancelamento com histórico de uso. Vinte testes unitários aprovados: 13 de saldo e 7 do contrato inicial de venda/quitação de T-5.4b. Multiplicação de quantidade por preço unitário com limite financeiro, rejeição de valores injetados e UUIDs normalizados. Preparação persistente de T-5.4b: migration de quantidade por item, padrão 1, total validado contra snapshot e detalhe com quantidade; 46 testes de integração de cobranças/pagamentos aprovados. Contrato imutável de pacote e venda transacional implementados no serviço interno, com snapshot/item/cobrança/auditoria e consulta de quitação derivada; validação desta continuação registrada no diário. Crédito/cancelamento persistidos com quitação, idempotência, auditoria e bloqueio conservador de estorno na aplicação e SQL implementados; consulta separa unidades de quitação financeira. Reservas/consumos/liberações persistentes implementados com conferência de sessão, validade, saldo e exclusividade de cobertura no SQL; validação registrada no diário. Sincronização transacional de cobertura existente com conclusão, cancelamento/falta e remarcação implementada; ordem de locks também aplicada à sucessão de séries. Cobertura inicial continua explícita. Aprovação admin por consumo/versão/destino e devolução de unidade integrada à correção da agenda implementadas; preservação do histórico e revalidação de perfis. API privada de venda, detalhe/lista/histórico paginados, movimentação e aprovação implementada com sessão/CSRF e projeções mínimas; evidências no diário. Interface inicial de venda conferida, lista/saldo/histórico e ativação/encerramento de crédito sem uso implementada em `/financeiro/pacotes`, integrada a Minha conta. Seleção paginada de sessões por horário e reserva/liberação com confirmação e reenvio idempotente implementadas na interface; consulta mínima com escopo/validade/saldo/cobertura e cursor preciso. Consulta administrativa mínima de consumos/versão/aprovação existente implementada para preparar a conferência, restrita ao admin e sem conteúdo clínico. Interface administrativa de conferência/aprovação de ajustes implementada com escolha de destino/motivo, confirmação e retomada idempotente após resposta perdida. Ressarcimento/cancelamento financeiro após uso e prevenção global de cobrança automática duplicada pendentes. A tarefa principal não é contabilizada como concluída. Suposições e limites em `docs/regras/pacotes.md`.

##### T-5.4e.1 — Persistir política global e compor emissão manual com sessão

**Descrição:** Disponibilizar ativação administrativa explícita, bloqueada por legado sem origem ou coberturas conflitantes, e criação atômica de cobrança manual vinculada a sessão concluída.

**Arquivos/pastas:** `src/modules/financeiro/domain/politica-faturamento.ts`, `src/modules/financeiro/application/politica-faturamento.ts`, `src/modules/financeiro/application/cobrancas.ts`, `prisma/migrations/20261110000300_politica_faturamento_global/`, `tests/unit/politica-faturamento.test.ts`, `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.2, T-5.4a/d, T-5.5e.2/e.3/e.5.

**Critérios de aceite:**

- [x] Política opt-in por clínica, admin atual, confirmação literal, referência, idempotência e auditoria atômica; sem ativação automática.
- [x] Itens legados sem origem, inclusive pagos/cancelados, e coberturas conflitantes impedem ativação; sem alteração silenciosa do histórico.
- [x] Emissão manual identificada confere evento, revisão, paciente, serviço, profissional e horário e grava origem no mesmo commit; reenvio/concorrência não duplicam.
- [x] Guarda SQL exige origem por item e impede sobreposição com mensalidade, inclusive quando a aplicação usa composição interna.
- [x] Contratos anteriores continuam válidos com política desativada e hashes idempotentes anteriores são preservados.

**Limites e próxima etapa:** base de política sem endpoint/tela de ativação. O seletor da tela foi integrado em T-5.4e.3; ativação operacional ainda depende de validar os emissores, conciliar legado por fluxos explícitos e homologar. Casos legados não elegíveis permanecem bloqueados. Não certifica todos os eventos da outbox, não define pagador/vencimento automático e não encerra T-5.4/T-5.5. Runbook: `docs/operacao/politica-faturamento-global.md`. Base concluída tecnicamente: 1.028 unitários e 422 de integração financeira/infraestrutura aprovados; check completo, build isolado, standalone e 3/3 testes de produção aprovados. Regressão web de cobranças/pacotes: 50/50 aprovados (25 desktop + 25 mobile), com saída 0. Progresso principal 36/55 (65,5%).

##### T-5.4e.2 — Consultar e conferir sessões para a cobrança identificada

**Descrição:** Preparar o seletor de sessão com lista paginada por paciente e conferência privada de cobertura/preço/pagador, reutilizando as regras existentes sem emitir dívida.

**Arquivos/pastas:** `src/modules/financeiro/application/sessoes-cobrancas.ts`, `src/modules/financeiro/infrastructure/sessoes-cobrancas-http.ts`, `src/app/api/financeiro/cobrancas/sessoes/route.ts`, `tests/integration/cobrancas.test.ts`, `tests/e2e/cobrancas.spec.ts`.

**Dependências:** T-5.4e.1, T-5.5e.2/e.3, T-5.2.

**Critérios de aceite:**

- [x] Listar até 20 sessões por paciente e página, com cursor validado no mesmo contexto, ordenação por início/ID e DTO mínimo sem dados clínicos.
- [x] Excluir agendadas, revisões corrigidas, origens/coberturas existentes e contextos com cobrança manual sem vínculo, inclusive paga/cancelada.
- [x] Conferir novamente contexto, cobertura, habilitação, preço, pagador e vencimento sem persistir efeitos financeiros.
- [x] API autentica e valida permissões antes do corpo/parâmetros, exige CSRF/origem no POST de conferência, recusa campos desconhecidos e retorna respostas privadas.
- [x] Verificações de tipos, lint, formatação, compilação e testes focais de integração/API aprovadas.

**Andamento:** concluída tecnicamente. Aprovados 29 testes focais de integração (dez novos), repetição final dos dez cenários da consulta, 12 cenários web de API/regressão (seis desktop + seis mobile), check completo, build isolado, standalone e 3/3 testes de produção, com saída 0. Conferência/cobertura não persistem efeitos e a resposta informa se a política exige vínculo. Evidências no diário. Não ativa política nem adiciona o seletor à tela. Próxima subetapa: T-5.4e.3, escolha de sessão e confirmação na interface de cobrança, preservando rascunho e pedido idempotente após resposta perdida. T-5.4/T-5.5 continuam abertas; progresso principal 36/55 (65,5%).

##### T-5.4e.3 — Escolher sessão e confirmar cobrança na interface

**Descrição:** Integrar a consulta de T-5.4e.2 à tela de cobranças e compor o comando identificado de T-5.4e.1, mantendo os controles de rascunho, preço e retomada existentes.

**Arquivos/pastas prováveis:** `src/app/financeiro/cobrancas/`, `src/modules/financeiro/infrastructure/pagina.ts`, `tests/e2e/cobrancas.spec.ts`, `docs/operacao/politica-faturamento-global.md`.

**Dependências:** T-5.4e.1/e.2, T-5.2 e skill de frontend aplicável.

**Critérios de aceite:**

- [x] Após selecionar paciente, consultar sessões paginadas com estados de carregamento, vazio e erro; ausência de opções não é prova de ausência de dívida/cobertura.
- [x] Selecionar sessão fixa serviço, profissional, instante e revisão em um único item; trocar paciente/sessão exige proteger o rascunho e invalidar a conferência anterior.
- [x] Conferir preço aplicável, pagador e vencimento pela API; mostrar sessão, data/horário, valor e confirmação explícita antes de emitir com vínculo.
- [x] Quando a política exigir vínculo, impedir nova emissão sem sessão; com política desativada, preservar o fluxo anterior sem alterar seus pedidos idempotentes.
- [x] Resposta perdida preserva exatamente corpo/chave enviados; mudança de conta, cobertura, revisão ou preço exige recuperação/conferência adequada sem emitir outra dívida por suposição.
- [x] Fluxo operável por teclado e em celular, sem conteúdo clínico; testes cobrem sucesso, conflito, rascunho e resposta perdida com origem única.

**Limites:** não ativar a política, conciliar legado ou decidir pagador/vencimento automático por meio desta tela. Não fecha isoladamente T-5.4/T-5.5; verificar os demais aceites principais antes de alterar o percentual.

**Andamento:** interface implementada com origem explícita, consulta/paginação por paciente, resumo da sessão, conferência de pagador/vencimento/preço, item único e vínculo no mesmo comando de emissão. Modo manual permanece disponível somente quando a política permite. Guardas opcionais de conta no HTTP preservam os contratos/hash anteriores; a UI envia sempre a conta original e congela o pedido após resposta perdida. Concluída tecnicamente: 28 cenários web distintos validados em rodadas desktop/mobile (14 por dispositivo), incluindo 13/13 mobile, focal desktop de preço e oito verificações finais de recuperação/compatibilidade com saída 0. Check completo inicial, lint/formatação focais finais, build final isolado, standalone e 3/3 testes de produção aprovados. Capturas de 320 a 1440 px sem overflow, teclado e revisão visual concluídos. Corrigidos foco assíncrono, descrição duplicada do diálogo e leitura civil do vencimento. Relatório em `docs/homologacao/seletor-cobranca-ui.md` e diário. Não ativa a política nem encerra os aceites pendentes de T-5.4/T-5.5. Progresso principal 36/55 (65,5%).

##### T-5.4e.4.1 — Diagnosticar itens financeiros legados sem origem

**Descrição:** Listar internamente, por item/paciente, as pendências que impedem a política global e sua estrutura financeira, sem inferir sessão ou alterar dívida/histórico.

**Arquivos/pastas:** `src/modules/financeiro/application/legado-faturamento.ts`, `src/modules/financeiro/application/politica-faturamento.ts`, `tests/integration/cobrancas.test.ts`, `docs/operacao/politica-faturamento-global.md`.

**Dependências:** T-5.4e.1, T-5.5e.1/e.2, T-5.2/T-5.3.

**Critérios de aceite:**

- [x] Admin atual consulta no escopo da clínica, com lock financeiro e parâmetros estritos; financeiro/recepção/profissionais não recebem esta conferência administrativa.
- [x] Paginar até 20 itens sem origem por página, validar cursor no mesmo filtro e permitir filtro por paciente sem ocultar histórico por inatividade.
- [x] Manter pagas/canceladas e restrições de múltiplos itens/unidades; excluir pacote, competência mensal e origem já vinculada.
- [x] Resposta sem prontuário, conteúdo de snapshot, autoria interna ou sessão inferida; saldos são da cobrança inteira, sem rateio de desconto por item.
- [x] Consulta não altera valores, origem, pagamentos ou auditorias e não certifica legado nem autoriza ativação automática.
- [x] Checks e testes focais de diagnóstico/política aprovados e limites documentados.

**Andamento:** serviço interno implementado e 26 focais de integração aprovados, sendo oito novos da consulta e 18 de regressão da política global. Sem migration, API/tela nova, classificação persistida, vínculo ou ativação. Check completo (lint/tipos/formatação), build isolado, standalone e 3/3 testes de produção aprovados com saída 0. Sem alteração visual após a entrega de T-5.4e.3; não se reapresentam os testes web dessa entrega como nova execução deste diagnóstico. Próxima etapa: expor a conferência administrativa e definir comandos explícitos de conciliação para os casos elegíveis; canceladas/múltiplos itens continuam bloqueadas até tratamento próprio. Não altera os 55 itens principais; progresso 36/55 (65,5%).

##### T-5.4e.4.2a — Expor API administrativa de diagnóstico do legado

**Descrição:** Disponibilizar consulta privada e somente de leitura dos itens legados e do resumo global, reutilizando as guardas e serviços existentes antes da futura interface administrativa.

**Arquivos/pastas:** `src/modules/financeiro/infrastructure/legado-faturamento-http.ts`, `src/app/api/financeiro/legado/route.ts`, `tests/e2e/cobrancas.spec.ts`, `docs/operacao/politica-faturamento-global.md`.

**Dependências:** T-5.4e.4.1, T-5.4e.1 e infraestrutura web isolada.

**Critérios de aceite:**

- [x] GET exige autenticação e admin atual antes de validar os parâmetros, reconferindo acesso nos serviços; respostas privadas sem cache.
- [x] Consultas estritas `tipo=itens` (paciente/cursor opcionais) e `tipo=resumo` (global, sem filtro) recusam campos desconhecidos/repetidos e cursores fora do escopo.
- [x] Pagas/canceladas, restrições e saldo da cobrança inteira são mantidos; não expor prontuário, conteúdo completo de snapshot, hashes ou autoria interna.
- [x] Resumo sinaliza apenas pendências técnicas; `ativacaoAutorizada` é sempre falsa. Rota não oferece POST/ativação/reclassificação/vínculo.
- [x] Testes de API validam perfis, revogação, paginação e ausência de efeitos financeiros; checks/build aprovados e limites documentados.

**Andamento:** concluída tecnicamente. Oito cenários novos de API aprovados (quatro desktop + quatro mobile), com saída 0 e bancos descartáveis removidos após confirmação de propriedade. Check completo (lint/tipos/formatação), build isolado, standalone e 3/3 testes de produção aprovados. Sem alteração visual, migration, classificação persistida ou ativação. Evidências no diário e runbook. Próxima etapa: T-5.4e.4.2b, consulta administrativa na interface com agrupamento por cobrança, filtro, paginação e aviso contra somar/ratear valores repetidos por item. Não fecha T-5.4/T-5.5; progresso principal 36/55 (65,5%).

##### T-5.4e.4.2b — Conferir legado na interface administrativa

**Descrição:** Exibir resumo global e itens sem origem, somente para admin, para preparar futura conciliação explícita sem alterar dados financeiros.

**Arquivos/pastas:** `src/app/financeiro/legado/`, `src/modules/financeiro/infrastructure/legado-faturamento-pagina.ts`, `src/modules/financeiro/application/legado-faturamento.ts`, `src/app/acesso/page.tsx`, `tests/e2e/cobrancas.spec.ts`, `docs/homologacao/`.

**Dependências:** T-5.4e.4.2a, T-5.4e.4.1 e skill de frontend aplicável.

**Critérios de aceite:**

- [x] Sessão/admin exigidos no servidor antes de transmitir dados; link somente para admin na navegação e nenhuma leitura clínica.
- [x] Mostrar contagens globais, estado da política e sobreposição detectada, sem botão de ativação ou indicação de autorização por ausência de pendência.
- [x] Agrupar itens por cobrança, mostrando paciente, serviço/profissional, quantidade, valor do item e restrições; saldo/recebimento/desconto identificados como valores da cobrança inteira, sem somá-los por item.
- [x] Paginar com recuperação de consulta obsoleta e permitir filtrar pelo paciente de uma cobrança exibida, inclusive histórico inativo; limpar filtro preserva o entendimento do resumo global.
- [x] Estados de carregamento, erro e vazio não certificam legado; ações permanecem somente de consulta, sem inferir sessão por valor/data.
- [x] Verificar teclado, desktop/mobile, perfis e valores repetidos por item, documentando inspeção visual e limites de conciliação.

**Limites:** comandos de conciliação/casos não elegíveis serão definidos em subetapa própria. Tela não ativa política nem modifica valores, pagamentos, cancelamentos ou origem. Não altera o progresso das tarefas principais por si só.

**Andamento:** interface implementada com guarda no layout/página antes dos dados, link restrito a admin, resumo global e agrupamento por cobrança. Consulta somente de leitura, filtro pelo paciente exibido, paginação sem duplicar cabeçalhos financeiros, recuperação de cursor obsoleto e remoção do conteúdo após perda de perfil. Resumo projetado em um único serviço compartilhado pelo SSR e HTTP. Check completo, build isolado, standalone e 3/3 testes de produção aprovados; sete cenários novos de UI preparados junto dos quatro de API. Concluída tecnicamente: 22 cenários web distintos aprovados (11 por dispositivo), incluindo primeira rodada completa e revisão focal desktop de quatro casos, com repetição mobile direta em PTY (11/11 e saída 0). Após revisão: lint/formatação focais, build final isolado, standalone e 3/3 testes de produção aprovados. Capturas de 320 a 1440 px, nome longo/arquivo e teclado verificados. Relatório em `docs/homologacao/legado-financeiro-ui.md`; encerramentos compostos interrompidos documentados, sem atribuir marcador antigo à rodada final. Conciliação efetiva e ativação permanecem pendentes; progresso principal 36/55 (65,5%).

##### T-5.4e.4.3a — Conciliar explicitamente item individual e sessão no serviço administrativo

**Descrição:** Conferir um item legado e um evento de conclusão escolhidos explicitamente; vincular dívida existente pelo comando transacional já protegido, sem inferir sessão por valor/data.

**Arquivos/pastas:** `src/modules/financeiro/application/conciliacao-legado.ts`, `src/modules/financeiro/application/concluir-sessao/conferir-avulsa.ts`, `src/modules/financeiro/domain/concluir-sessao/conferencia-avulsa.ts`, `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.4e.4.1/4.2b, T-5.5e.2 e política administrativa de T-5.4e.1.

**Critérios de aceite:**

- [x] Admin atual autorizado antes da entrada, sob lock financeiro; reenvio não contorna revogação.
- [x] Conferência do item exato independe da primeira página; contexto divergente ou origem existente são recusados.
- [x] Dívida individual aberta/parcial/paga pode receber origem explícita sem mudar valores, snapshots, recebimentos, recibos ou outbox.
- [x] Cancelada/múltiplos itens continuam bloqueados; confirmação literal, evento, revisão e chave são obrigatórios.
- [x] Concorrência/reenvio preservam uma origem/auditoria; falha real da auditoria reverte vínculo.

**Andamento:** 11 cenários novos de integração aprovados em banco descartável. Regressão completa: 418/418 testes de cobranças aprovados, incluindo os 11 novos; 1.028 unitários, oito cenários HTTP, check, lint final, build isolado/standalone e 3/3 testes de produção aprovados com saída 0. Evidências finais no diário. Não ativa política/worker nem certifica todo o legado.

##### T-5.4e.4.3b — Expor conferência e vínculo pela API privada

**Descrição:** Disponibilizar GET de conferência por item/evento e POST de vínculo administrativo em rota separada do diagnóstico somente leitura.

**Arquivos/pastas:** `src/modules/financeiro/infrastructure/conciliacao-legado-http.ts`, `src/app/api/financeiro/legado/conciliacao/route.ts`, `tests/e2e/cobrancas.spec.ts`.

**Dependências:** T-5.4e.4.3a e infraestrutura web isolada.

**Critérios de aceite:**

- [x] Identidade/admin antes de parâmetros/corpo; dados privados sem conteúdo clínico.
- [x] POST exige origem/CSRF, conta esperada, corpo estrito e confirmação; precondição HTTP não altera hash de negócio.
- [x] GET sem efeitos, seleção exata; parâmetros repetidos/forjados e métodos indevidos recusados.
- [x] Conflitos concorrentes não alteram dinheiro ou outbox; reenvio idempotente validado por HTTP.

**Andamento:** serviço e API implementados; 11 testes novos de integração e oito cenários HTTP aprovados, incluindo desktop/mobile. Check, lint focal final, 1.028 unitários, build isolado/standalone e 3/3 testes de produção aprovados com saída 0. Regressão abrangente de cobranças concluída: 418/418 aprovados e banco descartável removido após confirmação de propriedade. Evidências finais no diário. UI assistida será T-5.4e.4.3c, com seleção explícita de sessão e revisão de paciente/serviço/profissional/horários/valores, preservação do pedido após resposta perdida e atualização do diagnóstico. Sem inferência automática nem ativação.

##### T-5.4e.4.3c.1 — Listar sessões para conciliação de item selecionado

**Descrição:** Preparar consulta administrativa paginada de sessões/eventos concluídos no contexto do item escolhido, permitindo seleção humana sem usar igualdade de preço/data como prova. Reutilizar preparação de cobertura para recusar pacote/mensalidade/origem já existente.

**Arquivos/pastas:** `src/modules/financeiro/application/sessoes-conciliacao-legado.ts`, `src/modules/financeiro/infrastructure/conciliacao-legado-http.ts`, `src/app/api/financeiro/legado/conciliacao/sessoes/route.ts`, `tests/integration/cobrancas.test.ts`, `tests/e2e/cobrancas.spec.ts`.

**Dependências:** T-5.4e.4.3a/b.

**Critérios de aceite:**

- [x] Admin atual e item da clínica conferidos antes da consulta; recusar cancelados/múltiplos itens/unidades sem sugerir correspondência automática.
- [x] Mostrar nomes administrativos, horários no fuso da clínica, evento e revisão, sem conteúdo clínico; respeitar contexto paciente/serviço/profissional.
- [x] Paginação/cursor no mesmo item/contexto, inclusive histórico, com testes de alteração de cobertura/versão e autorização concorrente.
- [x] Escolha não grava origem nem certifica o legado; confirmação final continua no comando transacional existente.

**Andamento:** consulta administrativa e GET de sessões implementados, com contexto do item, nomes administrativos/fuso, ordenação e cursor por item/sessão/revisão. Revalidação pela conferência avulsa compartilhada, sem preço/data inferidos. Primeira rodada corrigiu duas fixtures (data não retornada pelo agendamento e criação de mensalidade após avanço do relógio), sem flexibilizar regras. Rodada corrigida: 22 integrações aprovadas (11 novas e 11 de regressão); HTTP: 16 cenários aprovados (oito novos e oito de regressão). Concluída tecnicamente. Verificação adicional desktop/mobile de cursor vazio: 2/2 aprovada, sem somar repetições aos 16 cenários distintos. Lint e tipos aprovados no check; formatação inicial apontou quebra de linha após o ajuste do schema, corrigida e verificada em nova rodada integral com saída 0. Lint focal final, build isolado/standalone e 3/3 testes de produção aprovados com saída 0. Evidências e limites no diário. Sem mudança visual ou ativação; T-5.4/T-5.5 continuam abertas e progresso principal 36/55 (65,5%).

##### T-5.4e.4.3c.2 — Integrar revisão e vínculo explícito na tela de legado

**Descrição:** Permitir ao admin selecionar item elegível e sessão, conferir contexto e dívida e confirmar o vínculo com recuperação após resposta perdida.

**Arquivos/pastas:** `src/app/financeiro/legado/`, `tests/e2e/cobrancas.spec.ts`, `docs/homologacao/conciliacao-legado-ui.md`, `docs/operacao/politica-faturamento-global.md`.

**Dependências:** T-5.4e.4.3c.1, T-5.4e.4.2b e skill de frontend aplicável.

**Critérios de aceite:**

- [x] Seleção humana e revisão mostram paciente, serviço/profissional, horários, dívida/pagamentos integrais e efeito limitado à origem.
- [x] Confirmação explícita exige conferência atual; conflito pede reconferência sem emitir ou cancelar dívida.
- [x] Conta original/corpo/chave congelados após resposta desconhecida; mesmo pedido pode ser reenviado sem duplicação.
- [x] Após sucesso, atualizar diagnóstico/filtro; perda de acesso remove dados e bloqueia envio.
- [x] Testes web desktop/mobile, teclado, leitura dos valores e estados de erro/vazio; relatório visual sem ativar política/worker.

**Andamento:** concluída tecnicamente. Escolha, revisão e confirmação explícita na tela, com valores atuais e histórico preservado, reenvio da mesma solicitação, conta original e ocultação de dados após perda de acesso. Atualiza diagnóstico/filtro após confirmação e distingue item indisponível na consulta inicial de perda de acesso. Validação: 28 cenários web distintos, incluindo sete do fluxo novo e sete de regressão por configuração desktop/mobile, com repetição focal do caso de reenvio após ajuste de sincronização do teste; check completo, build direto isolado, standalone e 3/3 testes de produção aprovados. Inspeção visual de 320 a 1440 px, teclado, revisão de três pontos e relatório de homologação. Prévia Tailscale retomada com banco persistente, login e diagnóstico verificados. Sem migration/ativação; T-5.4/T-5.5 permanecem abertas e progresso principal 36/55 (65,5%).

#### T-5.5 — Cobrar conclusão de sessão idempotentemente

**Descrição:** Consumir outbox da conclusão e aplicar cobertura avulsa, pacote ou mensalidade; integrar compensações.

**Arquivos/pastas prováveis:** `src/modules/financeiro/application/concluir-sessao/`, `src/workers/`, `tests/integration/`.

**Dependências:** T-5.2, T-5.4, T-3.7, T-5.6.

**Critérios de aceite:**

- [x] Avulsa gera uma cobrança; pacote consome uma unidade; mensalidade referencia competência sem nova cobrança avulsa.
- [x] Evento repetido e execução concorrente produzem um único efeito.
- [x] Falha deixa evento retentável sem perda; reversão de conclusão compensa cobrança/consumo antes de finalizar reversão.

**Andamento técnico (T-5.5a):** contrato de decisão e preparação transacional interna implementados para conclusão/correção da outbox: consumo atual referencia o pacote sem novo débito; conclusão antiga é superada; correção exige compensação; ausência de pacote exige verificar outras coberturas, sem assumir avulsa. Consulta usa autorização atual, ordem de locks financeira/sessão e projeção mínima do banco, sem payload clínico. T-5.5b acrescenta origem imutável por sessão para consumo de pacote, com vínculo automático consumo/outbox, backfill histórico e validação SQL/transacional; referência preservada após devolução e exigida pela preparação. Origem/vínculo mensal acrescentados em T-5.5c e origem avulsa por vínculo explícito a cobrança existente em T-5.5e.2 abaixo. T-5.5e.3 acrescenta emissão avulsa por comando interno com conferência e auditoria atômicas. Consumidor e compensações das demais modalidades continuam pendentes. Não encerra T-5.5 nem a proteção global exigida por T-5.4. Regras em `docs/regras/faturamento-sessoes.md`; validação no diário.

**Situação após T-5.5e.5:** consumidor e confirmação durável concluídos tecnicamente, com resolução mensal explícita/opt-in adicional e emissão avulsa somente por comando conferido. Repetição, concorrência, rollback e retomada cobertos por integração. Critérios de aceite da tarefa marcados como atendidos com suporte das subetapas T-5.5d (compensações mensais/avulsas antes da finalização) e T-5.5e (emissão avulsa por comando conferido, consumidor com efeito e confirmação atômicas); a tarefa principal permanece aberta para ativação, política automática avulsa e proteção global exigida por T-5.4, sem alterar as 55 tarefas principais.

**Subtarefas seguintes:** T-5.5c — origem/vínculo mensal persistente; T-5.5d — compensações explícitas antes de finalizar reversões; T-5.5e — origem/emissão avulsa e consumidor com confirmação/recuperação atômicas. A divisão não altera as 55 tarefas principais.

**Andamento de T-5.5c:** concluída tecnicamente, com migration `20261108000100_origem_mensalidade_sessao`, origem exclusiva pacote/mensalidade, vínculo interno por evento com eventual emissão mensal atômica, reutilização por sessão e auditoria obrigatória na mesma transação. Preparação reconhece `coberto_por_mensalidade`; correção do comparecimento/cancelamento da dívida vinculada são bloqueados até compensação, na aplicação e SQL. Sem novo endpoint, botão ou confirmação da outbox. Validação: 867 testes unitários, 157 de integração abrangente mais um teste focal adicional de exclusividade e 52 cenários web de agenda/financeiro aprovados; check completo, build isolado, standalone e 3 testes de produção aprovados. Tarefa principal continua aberta.

**Andamento de T-5.5d.1:** backend concluído tecnicamente: aprovação administrativa e compensação mensal de cobertura implementadas no backend, com origem/dívida preservadas, confirmação explícita de manter mensalidade, sucessão imutável de aprovação pendente e aplicação atômica com transição/outbox/auditoria. Revogação de perfil invalida aprovação; nova sucessora pode ser conferida por outro admin. Sem nova UI/API, sem ajuste monetário ou confirmação de outbox. Validação: 881 testes unitários e 179 de integração aprovados, incluindo preservação de pagamento/recibo e outra sessão, sucessão/revogação de aprovação, SQL e atomicidade; 52 cenários web de agenda/financeiro, check completo, build isolado, standalone e 3 testes de produção aprovados. Guia em `docs/operacao/correcoes-mensais.md`. T-5.5 continua aberta.

**Andamento de T-5.5d.2a:** concluída tecnicamente: API privada `/api/financeiro/correcoes-mensais` implementada para admin: lista de sessões por contrato, detalhe da dívida/cobertura, histórico paginado e aprovação/substituição pelo comando existente. Autenticação/perfil antes de corpo/parâmetros, CSRF/origem/limite e DTOs sem conteúdo clínico ou dados internos de autoria. Aplicação permanece no fluxo da agenda. Validação: 881 unitários, 184 de integração e 54 cenários web distintos verificados em rodadas (52 da abrangente e 2 focais após corrigir a expectativa de revogação para 401/403); check completo, build isolado, standalone e 3 testes de produção aprovados. Sem UI nova ou ativação automática; T-5.5 continua aberta.

**Divisão de T-5.5d.2b:** `.1` — tela de consulta administrativa; `.2` — aprovação/substituição com confirmação financeira e retomada idempotente; `.3` — aplicação pela agenda com justificativa, confirmação e recuperação. São subetapas de T-5.5, sem alteração das 55 tarefas principais.

##### T-5.5d.2b.1 — Conferir correções mensais na interface

**Descrição:** Selecionar contrato e sessão de origem mensal para conferir situação, versão, cobrança, aprovação atual e histórico sem alterar dados financeiros.

**Arquivos/pastas:** `src/app/financeiro/correcoes-mensais/`, `src/modules/financeiro/infrastructure/correcoes-mensais-pagina.ts`, `src/app/acesso/page.tsx`, `tests/e2e/correcoes-mensais.spec.ts`.

**Dependências:** T-5.5d.2a, T-5.6b.

**Critérios de aceite:**

- [x] Admin autorizado antes da leitura; demais perfis sem link e sem dados na rota direta.
- [x] Contratos, sessões e histórico paginados; sessão/contrato e cursores validados no servidor.
- [x] Saldo do razão, competência, situação/versão e estado da aprovação distinguem conferência de aplicação.
- [x] Estados vazio, endereço inválido, falha, carregamento e acesso indisponível; navegação acessível em desktop/mobile.
- [x] Navegação não aprova, corrige nem altera cobranças; testes e verificação visual registrados no diário.

**Validação da interface:** 18/18 cenários web de consulta e regressão da API aprovados em desktop/mobile; larguras de 320 a 1440 px verificadas sem overflow. Check completo, build isolado, standalone e 3/3 testes de produção aprovados. Capturas e auditorias descritas no diário. Aprovação/substituição/aplicação na interface continuam em T-5.5d.2b.2/.3; T-5.5 permanece aberta, sem alteração do progresso principal (36/55; 65,5%).

##### T-5.5d.2b.2 — Aprovar e substituir correções mensais na interface

**Descrição:** Preparar aprovação administrativa com destino/motivo, reler a conferência, confirmar valores preservados e registrar pedido idempotente; substituir aprovação anterior apenas por referência explícita.

**Arquivos/pastas:** `src/app/financeiro/correcoes-mensais/aprovacao.tsx`, `src/app/financeiro/correcoes-mensais/conferencia.css`, `src/modules/financeiro/infrastructure/correcoes-mensais-http.ts`, `tests/e2e/correcoes-mensais.spec.ts`.

**Dependências:** T-5.5d.2a, T-5.5d.2b.1.

**Critérios de aceite:**

- [x] Resumo identifica paciente, atendimento, sessão/versão, destino, motivo, competência e valores antes da confirmação explícita de manter mensalidade.
- [x] Substituição identifica aprovação anterior; conflito exige nova consulta/seleção e preserva o histórico imutável.
- [x] Clique duplicado bloqueado; resposta perdida congela edição e reenvia corpo/chave originais sem duplicidade.
- [x] Perda de acesso bloqueia operação; retomada exige mesma conta autorizada, sem assumir autoria de outra sessão de login.
- [x] Rascunho/pedido em memória protegidos em links internos e recarga/fechamento; descarte exige decisão explícita.
- [x] Desktop/mobile, fluxo completo e falhas críticas exercitados no navegador; aprovação não aplica correção nem altera dinheiro.

**Andamento técnico:** concluída tecnicamente: aprovação/substituição implementadas na interface com conferência atual, confirmação financeira, proteção de rascunho e retomada idempotente. Precondição opcional de conta no POST impede trocar a autoria entre conferência e envio; UI sempre a informa. 32/32 cenários web aprovados, incluindo 16 de interface e 16 de API, com saída 0; verificação responsiva de 320 a 1440 px e foco de recuperação. Check completo, build isolado, standalone e 3/3 testes de produção aprovados. Aplicação na agenda permanece em T-5.5d.2b.3; T-5.5 segue aberta e o progresso principal permanece 36/55 (65,5%). Evidências e limites no diário.

##### T-5.5d.2b.3 — Aplicar a correção mensal aprovada pela interface

**Descrição:** Executar a correção administrativa pela API existente da agenda, com destino vinculado à aprovação vigente e justificativa própria, sem reemitir ou ajustar a mensalidade.

**Arquivos/pastas:** `src/app/financeiro/correcoes-mensais/aprovacao.tsx` (fluxo compartilhado), `src/modules/agenda/domain/estados.ts`, `src/modules/agenda/application/operacoes.ts`, `src/modules/agenda/infrastructure/sessoes-http.ts`, `src/modules/financeiro/application/concluir-sessao/compensar-mensalidade.ts`, `tests/e2e/correcoes-mensais.spec.ts`, `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.5d.1, T-5.5d.2b.2.

**Critérios de aceite:**

- [x] Ação disponível apenas para aprovação pendente com `podeAplicar`; estado terminal, versão divergente ou autorizador sem permissão bloqueiam a aplicação.
- [x] Resumo identifica aprovação, sessão/versão, situação anterior/destino e valores preservados; justificativa administrativa de 10 a 300 caracteres e confirmação explícita obrigatórias.
- [x] PATCH existente da agenda aplica transição, compensação, histórico, outbox e auditoria atomicamente; nenhuma nova dívida, alteração de pagamento/recibo ou confirmação automática da outbox.
- [x] Cliques duplicados bloqueados; resposta perdida preserva o pedido/chave e permite recuperação sem duplicar transição ou compensação.
- [x] Mudança de sessão/aprovação/permissão exige reconferência; falha de consulta após aplicação confirmada não repete o comando.
- [x] Fluxos de aplicação, bloqueio temporal, revogação, concorrência e recuperação exercitados em desktop/mobile, com verificação dos efeitos financeiros preservados.

**Andamento técnico:** concluída tecnicamente: aplicação mensal implementada no fluxo compartilhado da interface, com justificativa, confirmação, pedido idempotente e precondições de conta/aprovação conferidas. Validação: 881 testes unitários, 263 de integração e 60 cenários web aprovados em rodadas desktop/mobile com saída 0, incluindo preservação de pagamento parcial/recibo, concorrência, revogação, recuperação após resposta perdida e regressão da agenda. Check completo, build isolado, standalone e 3/3 testes de produção aprovados. Evidências e limites registrados no diário. T-5.5 permanece aberta para demais compensações, origem/emissão avulsa e consumidor; progresso principal permanece 36/55 (65,5%).

**Divisão de T-5.5e:** `.1` — conferência interna de candidatas manuais, sem autorização de emissão; `.2` — origem avulsa exclusiva e vínculo explícito a cobrança existente; `.3` — emissor avulso com preço/pagador/vencimento conferidos no servidor e tratamento de ambiguidades; `.4` — compensações avulsas; `.5` — consumidor com efeito/confirmação atômicos, recuperação e observabilidade. As subetapas não alteram as 55 tarefas principais nem liberam faturamento automático isoladamente.

##### T-5.5e.1 — Conferir cobranças manuais candidatas ao faturamento avulso

**Descrição:** Consultar candidatos de conciliação para uma conclusão atual sem cobertura, preservando dúvidas sobre cobranças manuais que não têm associação inequívoca à sessão. A consulta não decide vínculo nem emite dívida.

**Arquivos/pastas:** `src/modules/financeiro/domain/concluir-sessao/conferencia-avulsa.ts`, `src/modules/financeiro/application/concluir-sessao/conferir-avulsa.ts`, `src/modules/financeiro/application/mensalidades/contratos.ts`, `tests/unit/conferencia-avulsa.test.ts`, `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.5a, T-5.5b, T-5.5c, T-5.2.

**Suposições e limites:** instante do snapshot de preço não comprova atendimento; ausência de candidata no recorte não comprova ausência de cobrança manual. Cobrança quitada/cancelada não pode ser descartada da conferência por conveniência. Totais/desconto/saldo são da cobrança inteira, sem rateio por item. Emissão/vínculo futuros precisam de decisão e revalidação transacionais, inclusive ordenação de locks entre todos os emissores.

**Critérios de aceite:**

- [x] Somente conclusão canônica atual com comparecimento e sem origem, pacote ou mensalidade pode abrir conferência avulsa; correção/evento superado não vira emissão.
- [x] Candidatas pertencem à mesma clínica, paciente, serviço e profissional do snapshot de preço, sem dedução por proximidade de datas.
- [x] Itens de pacote/competência mensal excluídos; quitadas e canceladas preservadas na leitura; múltiplos itens/unidades e cancelamento sinalizados para conciliação.
- [x] Paginação de 20 itens por cursor estável suporta empates dentro da mesma cobrança e rejeita cursor fora do contexto; página posterior vazia não significa ausência global.
- [x] DTO mínimo sem payload/snapshot clínico, conteúdo bruto de preço, autoria, hash ou chave de pedido; perfil financeiro atual obrigatório.
- [x] Consulta não cria cobrança, origem, snapshot, recibo ou evento e nunca autoriza emissão/vínculo automático, mesmo sem candidatas.
- [x] Regras puras e consultas reais no banco cobrem escopo, perfis, pagamentos preservados, coberturas, estados e paginação; limites documentados.

**Andamento técnico:** concluída tecnicamente: conferência interna implementada, com classificação estrutural sem autorização automática. 891 testes unitários e 195 de integração financeira/infraestrutura aprovados, incluindo dez casos novos de regra e nove de consulta no banco. Check completo, build isolado, standalone e 3/3 testes de produção aprovados. Sem migration, API/UI nova ou habilitação de emissor/consumidor. Próxima subetapa: T-5.5e.2, origem avulsa e vínculo explícito a cobrança existente. T-5.5 segue aberta; progresso principal permanece 36/55 (65,5%). Evidências e limites no diário.

##### T-5.5e.2 — Vincular explicitamente sessão a cobrança avulsa existente

**Descrição:** Registrar origem avulsa exclusiva para conclusão canônica atual, mediante confirmação e escolha de um item manual individual. Revalidar no servidor e banco; manter cobrança, preço, pagamento, recibo e outbox existentes. Comando interno, sem endpoint ou botão nesta subetapa.

**Arquivos/pastas:** `src/modules/financeiro/domain/concluir-sessao/vinculo-avulso.ts`, `src/modules/financeiro/application/concluir-sessao/vincular-avulsa.ts`, `preparar.ts`, `conferir-avulsa.ts`, `src/modules/agenda/application/operacoes.ts`, `src/modules/financeiro/application/{cobrancas,creditos-pacotes}.ts`, `prisma/schema.prisma`, `prisma/migrations/20261109000100_origem_avulsa_sessao/`, `tests/unit/vinculo-avulso.test.ts`, `tests/integration/cobrancas.test.ts`, `tests/e2e/pacotes.spec.ts`.

**Dependências:** T-5.5a/b/c, T-5.5e.1, T-5.2, T-5.3.

**Critérios de aceite:**

- [x] Comando estrito exige evento, item, versão, chave, motivo permitido e confirmação literal; identidade e valores são derivados do banco.
- [x] Origem imutável exclusiva por sessão/evento/item/cobrança; chave por clínica/autor detecta corpo divergente e reutiliza pedido idêntico com autorização atual.
- [x] Só aceita um item manual de uma unidade, não cancelado, no mesmo paciente/serviço/profissional/clínica e sem pacote ou mensalidade; quitação e data distante não impedem vínculo explícito.
- [x] Auditoria obrigatória na mesma transação; falha reverte origem sem alterar valores, pagamento, recibo ou outbox. Validações SQL repetidas no fechamento.
- [x] Consulta exclui item já vinculado; preparação reconhece cobertura avulsa e sinaliza sobreposição mensal posterior. Correção/cancelamento/adoção por pacote exigem etapa explícita futura de compensação.
- [x] Testes de concorrência, reenvio, permissões atuais, contexto, rollback e bypass SQL aprovados; regressões financeiras, agenda e verificações do projeto concluídas.

**Andamento técnico:** concluída tecnicamente: origem avulsa exclusiva, vínculo explícito idempotente, auditoria transacional e guards SQL/aplicação implementados. Conferência separa preço unitário do total do item; várias unidades continuam exigindo conciliação. Aprovados 911 testes unitários, 222 de integração financeira/infraestrutura e 51 cenários web nas rodadas finais limpas (20 de pacotes desktop e 31 de agenda/cobranças/pacotes mobile). Onze cenários de agenda/cobranças desktop também passaram nas rodadas anteriores. Lint, tipos, formatação, build isolado, standalone e 3/3 testes finais de produção aprovados. Correções de fixture/data e limpeza transacional do banco de teste, rodadas intermediárias e evidências descritas no diário. Sem API/UI nova, emissão automática, consumidor ou compensação avulsa. T-5.5/T-5.4 permanecem abertas; progresso principal 36/55 (65,5%). Próxima subetapa: T-5.5e.3, emissão avulsa com conferência no servidor.

##### T-5.5e.3 — Emitir cobrança avulsa com conferência transacional

**Descrição:** Criar cobrança individual de sessão concluída, snapshot de preço e origem avulsa na mesma transação. Extrair o emissor manual compartilhável, preservar seu contrato público e alinhar locks dos emissores. Conferência interna oferece preço do instante da sessão, versão, pagador e vencimento para confirmação explícita.

**Arquivos/pastas:** `src/modules/financeiro/domain/concluir-sessao/emissao-avulsa.ts`, `src/modules/financeiro/application/concluir-sessao/emitir-avulsa.ts`, `src/modules/financeiro/application/{cobrancas,precos}.ts`, `prisma/migrations/20261109000200_emissao_avulsa_sessao/`, `tests/unit/emissao-avulsa.test.ts`, `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.5e.2, T-5.1, T-5.2, T-5.6, T-5.7, T-3.7.

**Suposições:** vencimento é uma data civil explicitamente escolhida pelo financeiro e validada pelas regras atuais, sem política automática nova de prazo. Pagador é paciente ou responsável ativo/verificado desse paciente, como na emissão manual existente. Preço corresponde ao instante real persistido da sessão, com prioridade da regra profissional/serviço; valor conferido é só precondição. Esta etapa emite sem desconto, não recebe pagamento e não confirma outbox. Qualquer candidata manual ainda sem vínculo no contexto exige conciliação, inclusive quitada/cancelada. Ausência de candidata não autoriza consumidor automático nem certifica ausência global de lançamentos legados fora desse recorte.

**Critérios de aceite:**

- [x] Entrada estrita exige evento, chave, versão, regra/valor conferidos, pagador, vencimento e confirmações literais; paciente, profissional, serviço, instante, valor cobrado e autoria são derivados/revalidados pelo servidor.
- [x] Conferência é somente leitura, com perfil atual, contexto ativo e sem autorização automática; preço/versão divergentes ou pagador inválido impedem a emissão antes de emitir.
- [x] Cobrança, item, snapshot, origem e três auditorias são atômicos; reenvio/concorrência da mesma sessão ou chave não geram nova dívida; corpo/modo diferente é conflito.
- [x] Evento superado/correção, pacote, mensalidade e qualquer candidata manual sem vínculo bloqueiam emissão; sessões distintas podem gerar dívidas próprias sem se confundir com origens já conciliadas.
- [x] SQL exige nova cobrança e novo snapshot na mesma transação, instante da sessão, autor/chave correspondentes, contexto ativo, ausência de desconto/candidatas e auditorias novas, com reconferência diferida. Vínculos manuais antigos permanecem válidos.
- [x] Emissores compartilham lock da razão antes de emitir; emissão manual em curso é observada antes da decisão. Limite sobre lançamentos manuais posteriores sem sessão está documentado.
- [x] Regras críticas, regressão financeira/infraestrutura, fluxos web afetados, lint, tipos, formatação, build e produção aprovados, com evidências e limites no diário.

**Andamento técnico:** concluída tecnicamente: conferência interna sem efeitos, emissor manual compartilhável e comando de sessão transacional/idempotente implementados. Migration e guards SQL revalidam cobrança/snapshot novos, instante/contexto, ausência de candidatas/desconto e auditorias no fechamento. Aprovados 934 unitários, 252 de integração financeira/infraestrutura e 50 cenários web financeiros (25 desktop + 25 mobile), check completo, build isolado, standalone e 3/3 testes de produção, com saída 0. Evidências e correções de fixture no diário. Sem endpoint/tela nova, confirmação de outbox ou ativação de worker; ausência de candidata no recorte não certifica ausência global de dívida legada. T-5.5/T-5.4 continuam abertas; progresso principal 36/55 (65,5%). Próxima subetapa: T-5.5e.4, compensações avulsas explícitas.

##### T-5.5e.4 — Compensações avulsas explícitas

**Divisão:** `.4a` — aprovação administrativa e compensação de cobertura conservando integralmente a cobrança; `.4b` — cancelamento monetário/estornos aprovados com conferência financeira própria; `.4c` — conferência, aprovação e aplicação assistidas pela interface/API. A conclusão de `.4a` não encerra `.4`, T-5.5 ou a proteção global de T-5.4.

###### T-5.5e.4a — Corrigir cobertura avulsa mantendo cobrança e pagamentos

**Descrição:** Permitir correção administrativa de presença/falta/cancelamento com aprovação específica da versão/estado/destino e confirmação de conservar a obrigação financeira integral. Persistir aprovação e compensação imutáveis, com transição/outbox/auditoria na mesma transação da aplicação.

**Arquivos/pastas:** `src/modules/financeiro/domain/concluir-sessao/{correcao-cobertura,compensacao-avulsa,compensacao-mensal}.ts`, `src/modules/financeiro/application/concluir-sessao/{compensar-avulsa,preparar}.ts`, `src/modules/agenda/domain/estados.ts`, `src/modules/agenda/application/operacoes.ts`, `prisma/schema.prisma`, `prisma/migrations/20261109000300_compensacoes_avulsas/`, `tests/unit/compensacao-avulsa.test.ts`, `tests/integration/cobrancas.test.ts` e listas de limpeza dos bancos descartáveis financeiros/web.

**Dependências:** T-5.5e.2, T-5.5e.3, T-5.5d.1, T-3.7.

**Suposições e limites:** a única decisão financeira desta subetapa é manter a cobrança integral. Não deduzir dispensa da dívida por correção de presença. Cobrança, preço, recebimentos, recibos e origem são preservados, inclusive para cobrança quitada. Esta aprovação não autoriza cancelamento monetário nem executa estorno; o fluxo monetário vinculado à correção pertence a `.4b`. Operações independentes do Financeiro mantêm suas regras atuais. Aprovar e aplicar são ações administrativas distintas; a agenda exige a referência explícita da aprovação avulsa. Sem nova tela ou endpoint de aprovação nesta subetapa.

**Critérios de aceite:**

- [x] Aprovação exige admin atual, sessão com origem avulsa, versão atual, destino/motivo válidos e confirmação literal de manter cobrança; entrada não aceita dinheiro, autoria ou clínica do cliente.
- [x] Aprovação imutável, idempotente por clínica/autor/chave; troca de corpo conflita e substituição da folha pendente é explícita, com bloqueio de aprovações já utilizadas.
- [x] Agenda exige `aprovacaoAvulsaId` da folha válida para estado/versão/destino; referência mensal, outra origem, ID antigo ou perfil revogado não permitem corrigir. Corpo legado sem a referência avulsa mantém o comportamento anterior.
- [x] Aplicação grava transição, evento, compensação e auditorias atomicamente. Reenvio não repete efeitos; falha de auditoria deixa aprovação retentável e preserva a sessão anterior.
- [x] SQL protege imutabilidade, versão, identidade financeira, autoria/admin atuais, relação entre aprovação/transição/evento/efeito e auditoria nova; não confirma mudança sem compensação correspondente no commit.
- [x] Preparação reconhece `compensacao_avulsa_registrada`; evento de conclusão antigo não vira nova dívida. Restabelecer comparecimento usa a mesma cobrança e cancelamento da agenda não cancela dinheiro.
- [x] Testes cobrem vínculos manuais e emissão nova, pagamento/recibo preservados, concorrência, substituição/revogação, referências divergentes, rollback e bypass SQL; regressões financeiras/agenda/mensalidade, check e build/produção aprovados.

**Andamento técnico:** concluída tecnicamente: aprovação administrativa imutável/idempotente, substituição explícita, aplicação com ID conferido e compensação de cobertura atômica implementadas para origem manual/emissão, conservando cobrança e pagamentos. Aprovados 950 unitários, 311 de integração financeira/infraestrutura em quatro arquivos, 29 cenários focais e 60 cenários web de agenda/correções mensais (30 desktop + 30 mobile), check completo, build isolado, standalone e 3/3 testes de produção, com saída 0. Novas tabelas incluídas nas limpezas dos harnesses financeiros. Evidências, limites e correção do trigger de auditoria no diário. A única mudança após as rodadas de código foi a documentação e dois rótulos descritivos de testes, sem alterar entradas/regras/asserções. Sem tela/endpoint de aprovação novo ou ativação de worker. T-5.5e.4 continua aberta para integração monetária/interface; T-5.4/T-5.5 abertas e progresso principal 36/55 (65,5%). Próxima subetapa: T-5.5e.4b, começando por cancelamento de dívida sem recebimento com aprovação própria.

###### T-5.5e.4b.1 — Cancelar dívida avulsa sem histórico de recebimento

**Descrição:** Conferir dívida após compensação de cobertura e exigir aprovação administrativa financeira própria antes de cancelar o saldo, preservando a origem e os valores históricos.

**Arquivos/pastas:** `src/modules/financeiro/domain/concluir-sessao/cancelamento-avulsa.ts`, `src/modules/financeiro/application/concluir-sessao/{cancelar-avulsa,compensar-avulsa}.ts`, `prisma/schema.prisma`, `prisma/migrations/20261109000400_cancelamento_avulsa_sem_recebimento/`, `tests/unit/cancelamento-avulsa.test.ts`, `tests/integration/cobrancas.test.ts` e limpezas dos harnesses financeiros/web.

**Dependências:** T-5.5e.4a, T-5.5e.2, T-5.5e.3, T-5.4.

**Limites:** backend interno; aprovação e execução exclusivas de admin atual, sem dupla autoria obrigatória. Recusar qualquer histórico de alocação, mesmo estornado. Não devolver dinheiro nem confirmar outbox. `.4b.2` tratará recebimentos/estornos; `.4c`, interface/API assistidas.

**Critérios de aceite:**

- [x] Conferência exige compensação de cobertura da versão atual e sessão faltou/cancelado; valor, clínica, cobrança, compensação e autoria são derivados no servidor.
- [x] Aprovação explícita, imutável e idempotente por chave; valor/versão divergentes e substituição implícita são recusados.
- [x] Aplicação reconfere folha, versão, estado, valor e admins atuais; cancelamento, resultado e auditorias são atômicos, com retry sem duplicação.
- [x] Qualquer recebimento anterior, mesmo estornado, impede este fluxo; cancelamento impede novos recebimentos e restauração de cobertura por aprovação antiga.
- [x] SQL impede bypass sem resultado/auditorias, adulteração e edição/exclusão dos registros; rota genérica permanece protegida.
- [x] Testes críticos e regressões financeiras/web, check completo, build e produção aprovados, com evidências no diário.

**Andamento técnico:** concluída tecnicamente. Conferência/aprovação/aplicação internas, migration, auditoria atômica, proteção contra bypass SQL e restauração de cobertura após cancelamento implementadas. Aprovados 965 unitários, 334 de integração financeira/infraestrutura em quatro arquivos, 23 focais, 50 cenários web financeiros (25 desktop + 25 mobile), check completo, build isolado, standalone e 3/3 testes de produção, com saída 0. Evidências e correções dos triggers registradas no diário. Sem nova tela/endpoint, devolução, confirmação de outbox ou ativação de worker. `.4b.2` e `.4c` continuam pendentes; T-5.5e.4/T-5.4/T-5.5 permanecem abertas. Progresso principal 36/55 (65,5%).

###### T-5.5e.4b.2 — Conferir cancelamento avulso com histórico de recebimento

**Descrição:** Definir e implementar tratamento explícito dos recebimentos antes de autorizar cancelamento de dívida avulsa. Separar reversão contábil de confirmação de devolução efetiva; nunca executar estorno de pagamento automaticamente por alteração na agenda.

**Arquivos/pastas prováveis:** `src/modules/financeiro/{domain,application}/concluir-sessao/`, `src/modules/financeiro/application/pagamentos.ts`, `prisma/schema.prisma`, nova migration, `tests/unit/`, `tests/integration/{cobrancas,pagamentos}.test.ts`, `docs/regras/faturamento-sessoes.md`.

**Dependências:** T-5.5e.4a, T-5.5e.4b.1, T-5.3.

**Critérios de aceite:**

- [x] Documentar cenários de recebimento parcial/total, pagamento já estornado e pagamento distribuído entre várias cobranças, com decisão explícita para casos não suportados.
- [x] Conferência identifica pagamentos/alocações afetados, saldo atual e operações necessárias, sem alterar dinheiro nem expor dados de outra clínica.
- [x] Aprovação própria registra o conjunto e valores conferidos; mudança posterior em alocação/estorno/sessão/autoridade invalida aplicação pendente.
- [x] Não estornar integralmente pagamento que também liquide outras obrigações para cancelar apenas uma sessão; bloquear esse caso até existir tratamento específico seguro.
- [x] Quando houver devolução, distinguir registro contábil de evidência/estado da devolução real, preservando recibos e rastreabilidade, sem chamada automática a provedor externo.
- [x] Aplicação permitida é idempotente, transacional e auditada; falha deixa nenhum efeito parcial e não libera novo faturamento da mesma origem.
- [x] Cobrir permissões, concorrência, alterações após conferência, recebimento parcial/total, pagamento compartilhado, rollback e tentativas via SQL; executar regressões afetadas.

**Divisão:** `.4b.2a` — classificação e conferência interna somente leitura; `.4b.2b` — aprovação própria, evidência de devolução e aplicação monetária. A conclusão da conferência não conclui `.4b.2` nem autoriza movimentação.

**Andamento técnico:** `.4b.2a` concluída tecnicamente. Consulta exclusiva de admin, com leitura sob lock, saldo atual, pagamento/alocação, recibo, estorno e assinatura para comparar conferências. Casos compartilhados são bloqueados inclusive após estorno; mais de 100 pagamentos impedem conferência parcial. Todas as respostas mantêm `permiteAplicar=false` e devolução não verificada. `.4b.2b` concluída tecnicamente: aprovação própria e declarações administrativas de conciliação para todos os pagamentos exclusivos já estornados, seguidas de cancelamento atômico. Pagamentos ativos/compartilhados continuam bloqueados; o comando não executa devolução ou estorno. O bloqueio de histórico no comando de `.4b.1` continua vigente. Interface/API em `.4c`.

**Validação de `.4b.2a`:** 972 unitários em 41 arquivos, 343 de integração financeira/infraestrutura em quatro arquivos, 32 focais (nove novos e 23 do cancelamento anterior), check completo, build isolado, standalone e 3/3 testes de produção, com saída 0. Evidências no diário. Sem nova rodada de desktop/mobile nesta consulta interna. Validação final de `.4b.2b` registrada separadamente abaixo. Progresso principal 36/55 (65,5%).

**Arquivos de `.4b.2a`:** `src/modules/financeiro/application/concluir-sessao/{cancelar-avulsa,conferir-recebimentos-avulsa}.ts`, `src/modules/financeiro/domain/concluir-sessao/recebimentos-avulsa.ts`, `tests/unit/recebimentos-avulsa.test.ts`, `tests/integration/cobrancas.test.ts` e documentação de regras. Sem alteração de schema/migration nesta parte.

**Arquivos de `.4b.2b`:** `src/modules/financeiro/domain/concluir-sessao/cancelamento-recebido.ts`, `src/modules/financeiro/application/concluir-sessao/cancelar-recebido-avulsa.ts`, helper de autorização em `cancelar-avulsa.ts`, `prisma/schema.prisma`, migration `20261110000100_cancelamento_avulsa_recebida`, `tests/unit/cancelamento-recebido.test.ts`, `tests/integration/cobrancas.test.ts` e listas de limpeza dos harnesses financeiros/web.

**Suposições de `.4b.2b`:** referência e disposição são declaração administrativa identificada, não confirmação bancária nem verificação automática de comprovante. Estorno contábil é feito explicitamente pelo Financeiro antes da nova conferência, preservando a operação e recibos. Pagamento compartilhado, ativo, sem recibo ou histórico acima de 100 permanece bloqueado. Não há chamada a provedor externo, novo endpoint/tela, confirmação de outbox ou ativação de worker. Sem dupla autoria obrigatória. Regras e sequência operacional em `docs/regras/faturamento-sessoes.md`.

**Validação de `.4b.2b`:** concluída tecnicamente: 992 unitários em 42 arquivos, 372 de integração financeira/infraestrutura em quatro arquivos (29 novos), 23 focais iniciais, 50 cenários web financeiros (25 desktop + 25 mobile), check completo, build isolado, standalone e 3/3 testes de produção, com saída 0. Aprovação/declarações e cancelamento implementados, com reconferência, idempotência, auditoria atômica e guards SQL. Evidências e limites no diário. Não executa devolução bancária ou estorno automático; declaração administrativa não é comprovação bancária. Interface/API assistidas de `.4c` e consumidor de `.5` continuam pendentes. T-5.5e.4/T-5.4/T-5.5 abertas; progresso principal 36/55 (65,5%).

##### T-5.5e.4c — Expor conferência e ações assistidas de compensação avulsa

**Descrição:** Integrar os comandos de cobertura e cancelamento já validados ao acesso privado e à interface, apresentando separadamente aprovação e aplicação. Não transformar alteração de presença em cancelamento ou devolução automáticos.

**Arquivos/pastas prováveis:** `src/modules/financeiro/application/concluir-sessao/` (adaptador mínimo de consulta), `src/app/api/financeiro/correcoes-avulsas/`, `src/app/financeiro/correcoes-avulsas/`, `src/modules/financeiro/ui/`, ligações da agenda/Financeiro e `tests/e2e/`.

**Dependências:** T-5.5e.4a, T-5.5e.4b.1, T-5.5e.4b.2, T-3.7.

**Critérios de aceite:**

- [x] Consulta privada mostra somente paciente/profissional administrativos, sessão/versão/estado, origem, cobrança/saldo, aprovação atual e compensação; não consulta ou retorna prontuário/notas privadas.
- [x] Separar conferência de cobertura anterior à correção e conferência monetária posterior; indicar quando o caso exige conciliação ou está bloqueado.
- [x] Endpoints distintos reutilizam schemas/casos de uso de aprovação/aplicação, com sessão atual, admin, CSRF/origem, limite de corpo e tratamento seguro de erros, sem expor SQL ou aceitar autoria/valores derivados do cliente.
- [x] Interface responsiva apresenta valor/motivo/versão e exige escolha explícita de manter cobrança ou seguir para cancelamento elegível; aprovação e aplicação não são encadeadas automaticamente.
- [x] Recebimentos/estornos/declarações e referência administrativa aparecem com semântica clara de devolução declarada versus não verificada; compartilhados/ativos/acima do limite são bloqueados.
- [x] Preservar chave e referência do comando após resposta perdida; reenvio retoma o mesmo pedido e consulta estado atual, sem duplicar aprovação/cancelamento ou reaplicar mudança de agenda.
- [x] Testar desktop/mobile, perfis, outra clínica, CSRF, versão/saldo obsoletos, concorrência, resposta perdida e retorno de erro; executar regressões afetadas, check e build/produção.

**Andamento técnico:** concluída tecnicamente: página privada `/financeiro/correcoes-avulsas` integrada à Minha conta de admin, lista/detalhe mínimos, APIs separadas de cobertura/cancelamento, confirmação com revisão/motivo/valor, substituição explícita, declaração administrativa e retomada do mesmo pedido após resposta perdida. Layout protege admin antes do streaming; leitor financeiro limitado a 32 KiB. Aprovados 992 unitários, 376 de integração financeira/infraestrutura em quatro arquivos, quatro focais de consulta, 23 cenários web (12 desktop + 11 mobile; captura repetida dispensada), focal visual/teclado e três execuções focais após ajuste final de apresentação. Check completo, build isolado, standalone e 3/3 testes de produção com saída 0. Capturas em 1440/1280/768/390/320 px, sem overflow; auditorias estáticas 0/0/5 alertas heurísticos revisados, rubrica 14/16. Evidências e limites em `docs/homologacao/conferencia-avulsa-ui.md` e diário. Sem ativação de worker, estorno/devolução automática ou restauração da prévia perdida.

**Situação de T-5.5e.4:** compensações de cobertura, cancelamento sem histórico, cancelamento após conciliação dos recebimentos e interface/API assistidas concluídos tecnicamente no escopo documentado. A declaração administrativa não comprova devolução bancária; casos não elegíveis continuam bloqueados. Não encerra o consumidor/recuperação da outbox de T-5.5e.5, a proteção global de T-5.4 ou T-5.5. Progresso principal permanece 36/55 (65,5%).

##### T-5.5e.5 — Consumir outbox com confirmação e recuperação atômicas

**Descrição:** Reconhecer cobertura/compensação persistida e, mediante resolução explícita, compor emissão/vínculo e confirmação no mesmo commit. Manter fila pendente quando faltar prova ou houver ambiguidade; retomar após rollback/reinício sem duplicar dinheiro ou consumo.

**Arquivos/pastas:** `src/modules/financeiro/{domain/concluir-sessao/consumidor.ts,application/concluir-sessao/consumir.ts}`, `src/workers/conclusoes-sessoes.ts`, `scripts/processar-conclusoes.ts`, `prisma/schema.prisma`, migration `20261110000200_processamento_conclusoes`, `tests/unit/consumidor-conclusoes.test.ts`, `tests/integration/cobrancas.test.ts`, limpezas dos harnesses financeiros/web, `.env.example` e runbook `docs/operacao/consumidor-conclusoes.md`.

**Dependências:** T-5.5a/b/c/d, T-5.5e.2/e.3/e.4, T-3.7 e infraestrutura de testes isolados.

**Suposições/limites:** outbox é imutável; confirmação separada por evento. Padrão somente reconhece efeitos existentes. Mensalidade exige resolução/opt-in adicional e ausência de manual solta no contexto. Avulsa exige comando original conferido; CLI não inventa pagador/vencimento nem escolhe candidata. Eventos/correções sem prova permanecem pendentes; não certificar cobertura global ou ativar worker na clínica automaticamente.

**Critérios de aceite:**

- [x] Confirmação durável única por evento, imutável após concluir, com prova de origem/compensação e escopo atual verificados também no SQL.
- [x] Cobertura existente não repete consumo ou dívida; emissão/vínculo solicitados e confirmação/auditorias são atômicos, com concorrência e replay controlados.
- [x] Outbox/payload permanecem intactos; conclusão superada não emite dívida, correção sem prova não é confirmada.
- [x] Falha reverte efeito e permite retentar; estado pós-rollback usa versão e não sobrescreve sucesso concorrente; pendência não bloqueia outros eventos.
- [x] Backoff limitado, escopo/opt-in explícitos, CLI por rodada/contínuo com encerramento gracioso e logs sem dados pessoais/credenciais/SQL.
- [x] Resolução mensal não ignora cobrança manual sem vínculo; avulsa exige confirmações/precondições originais; guards reavaliam mudanças no commit.
- [x] Testes de regras, permissões, concorrência, rollback, SQL e CLI, regressão financeira, check e build/produção aprovados com evidências.

**Andamento técnico:** concluída tecnicamente no escopo documentado. Confirmação durável, efeito/ack/auditorias atômicos, retentativas versionadas e recuperação concorrente implementados; CLI opt-in limitado a uma clínica, com reconhecimento padrão, mensalidade opcional e nenhuma emissão avulsa automática por suposição. Aprovados 1.012 unitários em 43 arquivos, 404 de integração financeira/infraestrutura em quatro arquivos (28 novos), 26 focais gerais e seis mensais ampliados, check completo, build isolado, standalone e 3/3 testes de produção, com saída 0. Evidências, diagnóstico da migration e limites no diário/runbook. Sem nova UI/API, backfill certificador, ativação de worker, alteração de ambiente real ou restauração da prévia perdida. T-5.4/T-5.5 continuam abertas para política/guarda global e homologação; progresso principal 36/55 (65,5%).

#### T-5.6 — Criar contratos de mensalidade

**Descrição:** Definir período coberto, vencimento, vigência, cancelamento e regras de alteração sem geração automática ainda.

**Arquivos/pastas prováveis:** `src/modules/financeiro/domain/mensalidades/`, `src/modules/financeiro/application/mensalidades/`, `src/app/financeiro/mensalidades/`, `prisma/migrations/`.

**Dependências:** T-5.2, T-5.1.

**Critérios de aceite:**

- [x] Competência, cobertura por serviço/profissional e pro rata estão definidos; padrão sem pro rata automático.
- [x] Encerramento evita competências posteriores sem apagar dívidas existentes.
- [x] Cobertura é consultável por T-5.5 com contrato/competência rastreáveis.

- [x] Cadastro, conferência e encerramento disponíveis em API privada/interface e exercitados no navegador.

**Subtarefas:** T-5.6a — domínio, persistência, idempotência/auditoria, consulta e integração com preparação de T-5.5; T-5.6b — API privada, consultas paginadas e interface com confirmação/retomada, sem geração automática. A subdivisão não altera as 55 tarefas principais.

**Andamento técnico:** T-5.6a implementada: migration `20261106001100_contratos_mensalidades`, contratos/encerramentos imutáveis, exclusão de sobreposição sob lock e SQL, calendário civil, pagador validado e auditoria atômica. Projeção rastreável contrato+competência em `mensalidadePrevista`; pacote simultâneo exige conciliação, sem cobrança automática. T-5.6b concluída tecnicamente: API privada, lista/detalhe paginados e interface `/financeiro/mensalidades` integrada a Minha conta, com conferência de pagador/valor/vigência/motivo, proteção de rascunho e retomada idempotente de criação/encerramento após resposta perdida. Validação em 97 testes de integração, 32 cenários web de API/regressão e seis cenários de interface em rodadas complementares. Esta tarefa de contratos está concluída; emissão automática continua em T-5.7/T-5.5. Condições comerciais reais continuam sujeitas à homologação da direção. Regras/suposições em `docs/regras/mensalidades.md`; evidências no diário.

#### T-5.7 — Gerar competências mensais com worker

**Descrição:** Executar geração periódica, recuperação de períodos perdidos, retries e observabilidade.

**Arquivos/pastas prováveis:** `src/workers/`, `src/modules/financeiro/application/mensalidades/`, `tests/integration/`.

**Dependências:** T-5.6, T-5.5.

**Critérios de aceite:**

- [x] Chave contrato+competência impede duplicidade em dois workers.
- [x] Meses com 28/29/30/31 dias e vencimento no dia 31 têm regra testada.
- [x] Parada/reinício recupera competências faltantes dentro de limite configurado.

**Estado técnico:** concluída em T-5.7a/b/c. Registro imutável e único por contrato/mês; emissão com origem exclusiva na competência, valor/vencimento derivados e auditoria na mesma transação; recuperação pelo razão em até 12 meses por lote, sem antecipar mês corrente da clínica. Estado operacional versionado, backoff de um minuto até seis horas, falhas isoladas por contrato e CLI de execução única/contínua com opt-in, escopo explícito e encerramento gracioso. Ciclo limitado a 20 lotes, intervalo de 60 a 3600 segundos. Migrations `20261107000100_competencias_mensalidades`, `20261107000200_emissao_mensalidades` e `20261107000300_worker_mensalidades`.

**Validação:** 867 testes unitários, 139 de integração, 40 cenários web desktop/mobile e 3 de produção aprovados; check completo, build isolado e standalone aprovados. Concorrência, calendário/vencimentos, rollback intermediário, reinício/backoff, isolamento de falhas, revogação de permissão, CLI real e SIGTERM verificados. Regras em `docs/regras/mensalidades.md`; operação e limites em `docs/operacao/worker-mensalidades.md`; evidências no diário.

**Liberação operacional:** desabilitada por padrão. A dependência de T-5.5 continua sendo gate de ativação: conclusão/compensações e exclusividade global entre modalidades ainda não estão prontas. Nenhum serviço foi instalado, habilitado na prévia ou implantado externamente. O modelo systemd é apenas exemplo revisável. Esta conclusão técnica não autoriza produção clínica/financeira nem resolve os aceites profissionais pendentes.

#### T-5.8 — Gerir contas a pagar e caixa diário

**Descrição:** Criar despesas, liquidação por método, abertura/fechamento e conciliação interna.

**Arquivos/pastas prováveis:** `src/modules/financeiro/application/caixa/`, `prisma/migrations/`.

**Dependências:** T-5.3.

**Critérios de aceite:**

- [x] Caixa físico considera dinheiro; resumo de recebimentos separa todos os métodos.
- [x] Fechamento registra saldo esperado, contado e diferença justificada.
- [x] Dia fechado não aceita edição destrutiva; ajuste posterior é rastreável.

- [x] Fluxos de despesas, caixa e ajustes acessíveis pela interface, com validação de ponta a ponta.

##### T-5.8a — Apurar recebimentos diários por método

Consultar os pagamentos e estornos registrados por dia civil da clínica para apoiar a conferência do caixa diário.

**Arquivos da etapa**

`src/modules/financeiro/application/caixa/recebimentos-diarios.ts`, `src/modules/financeiro/domain/pagamentos.ts`, `tests/integration/cobrancas.test.ts`.

Depende de T-5.3.

- [x] Admin e financeiro ativos consultam apenas a própria clínica.
- [x] Pix, cartão, dinheiro e convênio apresentam recebido, estornado e líquido em centavos, inclusive métodos zerados.
- [x] A data usa o fuso da clínica e cada pagamento entra uma vez, mesmo com várias alocações.
- [x] O estorno aparece no dia do registro e preserva o recebimento do dia original.

O líquido desta consulta representa o razão de recebimentos. O fechamento físico depende de abertura, despesas liquidadas em dinheiro, movimentações de caixa e contagem. As etapas T-5.8b/f integram despesas e liquidação, abertura e fechamento com ajuste rastreável, API e tela.

##### T-5.8b — Registrar e liquidar despesas

Registrar descrição, favorecido, valor em centavos e vencimento. Admin e financeiro podem consultar a despesa e registrar uma liquidação integral com método e data efetiva.

**Arquivos da etapa**

`src/modules/financeiro/application/caixa/despesas.ts`, `src/modules/financeiro/domain/despesas.ts`, `prisma/schema.prisma`, `prisma/migrations/20261110000400_despesas_liquidacoes/` e `tests/integration/cobrancas.test.ts`.

Depende de T-5.3. A leitura de recebimentos de T-5.8a será usada com as saídas na conferência de caixa.

- [x] Autorização atual e escopo da clínica para criar, ler e liquidar.
- [x] Liquidação integral única, com valor derivado da despesa e data efetiva validada.
- [x] Reenvio idêntico recupera o resultado. Chave com dados divergentes ou segunda baixa recebe conflito.
- [x] Auditoria na mesma transação e registros preservados contra alteração ou exclusão no SQL.

A etapa inicial usa uma baixa integral por despesa. Métodos aceitos incluem dinheiro, Pix, cartão, transferência e boleto. A apuração do caixa e os ajustes usam esses registros nas etapas T-5.8c/d. A interface foi integrada em T-5.8f.

##### T-5.8c — Abrir, conferir e fechar caixa diário

Registrar um caixa por clínica e data civil, com fuso e saldo inicial declarados. Conferir recebimentos e despesas em dinheiro e registrar contagem, diferença e justificativa.

**Arquivos da etapa**

`src/modules/financeiro/application/caixa/caixa-diario.ts`, `src/modules/financeiro/domain/caixa-diario.ts`, `prisma/schema.prisma`, `prisma/migrations/20261110000500_caixa_diario/` e `tests/integration/cobrancas.test.ts`.

Depende de T-5.8a e T-5.8b.

- [x] Abertura única por dia e clínica, com saldo inicial e fuso preservados.
- [x] Saldo esperado integra recebimentos em dinheiro e despesas liquidadas em dinheiro.
- [x] Estornos em dinheiro recebem declaração explícita de saída física na conferência.
- [x] Diferença entre esperado e contado exige justificativa e fica registrada.
- [x] Autorização, auditoria atômica e reenvio idempotente protegem abertura e fechamento.
- [x] Mudança dos movimentos exige nova conferência. Lançamentos posteriores são sinalizados na leitura do fechamento.

Validação concluída com 18 testes de integração aprovados, incluindo dez novos de fechamento e oito de regressão de despesas e recebimentos. Lint, tipos e formatação passaram.

Abertura e fechamento integram os serviços internos. Os ajustes e a API estão entregues em T-5.8d/e. A interface e a validação do fluxo completo foram concluídas em T-5.8f.

##### T-5.8d — Registrar ajustes posteriores ao fechamento

Adicionar revisões com motivo e valores reconferidos, vinculadas ao fechamento e à revisão anterior. Consultar a revisão atual e o histórico paginado.

**Arquivos da etapa**

`src/modules/financeiro/application/caixa/caixa-diario.ts`, `src/modules/financeiro/domain/caixa-diario.ts`, `prisma/schema.prisma`, `prisma/migrations/20261110000600_ajustes_fechamento_caixa/` e `tests/integration/cobrancas.test.ts`.

Depende de T-5.8c.

- [x] Revisões sequenciais exigem motivo, confirmação e referência da revisão anterior.
- [x] Concorrência e reenvio mantêm um registro por operação confirmada.
- [x] O banco reconfere totais, estornos, contexto e auditoria na transação.
- [x] Consulta apresenta fechamento original, revisão atual e histórico, com autorização financeira.
- [x] Lançamentos posteriores ficam detectáveis pela conferência da revisão atual.

A rodada final de integração aprovou 27 casos, incluindo nove novos de ajustes e 18 de regressão de caixa e despesas.

##### T-5.8e — Expor caixa e despesas na API financeira

Disponibilizar consultas de caixa por dia, recebimentos, conferência e histórico de ajustes. Disponibilizar criação e liquidação de despesas e comandos de abertura, fechamento e ajuste de caixa.

**Arquivos da etapa**

`src/modules/financeiro/infrastructure/caixa-despesas-http.ts`, `src/app/api/financeiro/caixa/route.ts`, `src/app/api/financeiro/despesas/route.ts` e `tests/e2e/cobrancas.spec.ts`.

Depende de T-5.8a/b/c/d.

- [x] Sessão e perfil financeiro conferidos antes do corpo e dos parâmetros.
- [x] Mutações exigem origem, CSRF e conta esperada, com revalidação de autorização nos serviços.
- [x] Consultas têm parâmetros estritos, respostas privadas e projeção administrativa.
- [x] Lista de despesas paginada e consulta do caixa por data sustentam a seleção na interface.
- [x] Testes HTTP cobrem operações, concorrência, perfis, campos inválidos, CSRF e paginação.

Oito cenários HTTP aprovados em configurações desktop/mobile. Check final, build isolado, preparação standalone e três testes de produção aprovados com saída 0. A primeira tentativa de build coincidiu com a regeneração do Prisma. A repetição sequencial passou e gerou as duas rotas dinâmicas. Evidências em `.local/ajuste-caixa-integracao-final.log`, `.local/caixa-despesas-web.log`, `.local/ajuste-caixa-check-final.log`, `.local/caixa-despesas-build-final.log` e `.local/caixa-despesas-production.log`.

##### T-5.8f — Integrar caixa e despesas à interface

Construir a tela financeira para selecionar o dia, abrir caixa, registrar e liquidar despesas, conferir movimentos e estornos, fechar e registrar ajustes com histórico.

**Arquivos prováveis**

`src/app/financeiro/caixa/`, navegação financeira e `tests/e2e/cobrancas.spec.ts`.

Depende de T-5.8e e da skill de frontend aplicável.

- [x] Admin e financeiro acessam a tela e a navegação com autorização atual.
- [x] Dia, fuso, estado do caixa e métodos de recebimento têm apresentação explícita.
- [x] Registro e liquidação de despesas têm revisão, confirmação e recuperação do mesmo pedido.
- [x] Fechamento e ajuste mostram esperado, contado, diferença, justificativa e decisões de estornos.
- [x] Mudança de conta remove os dados e o reenvio preserva a conta original.
- [x] Teclado, desktop/mobile, estados e fluxo integrado são verificados antes de concluir T-5.8.

**Andamento (11/11/2026):** interface integrada em `/financeiro/caixa` e na navegação de Minha conta. Dez cenários web aprovados (cinco desktop + cinco mobile), incluindo fluxo completo, reenvio após resposta perdida, conta original, permissões, estornos, saldo negativo e conflito de conferência. Check completo aprovado; inspeção de 320 a 1440 px, três correções de apresentação e evidências em `docs/homologacao/caixa-despesas-ui.md`. Fechamento técnico de T-5.8; progresso técnico principal 37/55 (67,3%), incluindo T-2.2 com aceite operacional ainda pendente. Pacotes/cobrança automática, repasses, recibos e validação financeira final mantêm seus próprios critérios abertos. Artefato e prévia registrados no diário.

#### T-5.9 — Apurar e liquidar repasses

**Descrição:** Calcular comissão sobre recebimentos alocados com regra snapshot e ajustes negativos de estorno.

**Arquivos/pastas prováveis:** `src/modules/financeiro/domain/repasses/`, `tests/unit/repasses/`, `tests/integration/`.

**Dependências:** T-5.1, T-5.3, T-5.4, T-5.7.

**Critérios de aceite:**

- [x] Pagamentos parciais e arredondamento não excedem comissão total.
- [x] Pacote/mensalidade têm rateio explícito aprovado: repartir base recebida pelos créditos/sessões elegíveis sem duplicar remuneração.
- [x] Reprocessamento não duplica itens; estorno após repasse pago gera ajuste futuro; profissional vê somente o próprio.

**Situação atual (15/11/2026):** apuração e liquidação avulsas, integração com caixa/despesas, consulta própria, política declarada, conferência de fontes, comparação de revisões, composição/apuração de pacotes e sua integração ao saldo/liquidação/caixa concluídas tecnicamente nas subtarefas abaixo. Critérios da tarefa agora marcados como atendidos com suporte das subetapas T-5.9a (contrato, arredondamento e acumulação por BigInt), T-5.9f/g/h (apuração, liquidação, duplicidade, estorno futuro e consulta própria) e T-5.9h (rateio explícito de pacote/mensalidade). T-5.9 permanece aberta para condições/composição/apuração mensal, integração dos rateios mensais e interfaces de composição/apuração dos pacotes; não confundir entregas parciais com aprovação comercial real dessas modalidades. Rodada focada de integração de repasses/estornos em 15/11 (`tests/integration/reversoes-financeiras-regressao` + `financeiro-integrado`): 7/7 aprovados, EXIT 0.

##### T-5.9a — Calcular direito cumulativo sobre recebimentos

**Descrição:** Implementar contrato puro para calcular comissão total pela regra snapshot e direito proporcional ao recebido líquido acumulado da base elegível. Derivar o movimento pela diferença entre os direitos anterior e atual, inclusive redução por estorno, sem executar liquidação nem presumir rateio entre itens/modalidades.

**Arquivos/pastas:** `src/modules/financeiro/domain/repasses/recebimentos.ts`, `tests/unit/repasses/recebimentos.test.ts`, `docs/regras/repasses.md`.

**Dependências:** T-5.1 e contrato de pagamentos de T-5.3. Esta subetapa não depende de ativar as modalidades de T-5.4/T-5.7; persistência e rateio operacional continuam na tarefa principal.

- [x] Entradas estritas em centavos; base/recebidos limitados, regra válida e fixo acima da base rejeitado.
- [x] Comissão total e direitos cumulativos usam BigInt, arredondamento comercial e atingem exatamente o total ao quitar.
- [x] Parcelamento não duplica arredondamento; repetição não altera o direito e redução gera diferença negativa exata.
- [x] Testes cobrem fronteiras, limite monetário, gratuidade, descontos explícitos e invariantes de conservação.
- [x] Limites de integração e rateio de pacotes/mensalidades documentados, sem efeitos financeiros ou aprovação comercial presumida.

**Andamento:** contrato puro implementado e 55 testes focais de repasse/preços aprovados em dois arquivos. Sem persistência, API, liquidação ou rateio presumido para pacotes/mensalidades. Não encerra T-5.9 nem altera as 55 tarefas principais; progresso técnico permanece 37/55 (67,3%). Evidências e validação estática no diário.

##### T-5.9b — Conferir bases avulsas no razão persistido

**Descrição:** Consultar uma cobrança autorizada e derivar o direito atual de repasse de uma base avulsa individual identificada. Separar bloqueios de origem, estrutura, modalidade, correção e snapshot; não presumir rateio nem registrar movimento.

**Arquivos/pastas:** `src/modules/financeiro/application/repasses/bases.ts`, `tests/integration/cobrancas.test.ts`, `docs/regras/repasses.md`.

**Dependências:** T-5.9a, T-5.3 e origens avulsas de T-5.5e.2/e.3.

- [x] Admin/financeiro atuais autorizados antes de parâmetros, com escopo da clínica e revalidação após lock do razão.
- [x] Base usa snapshot original e líquido recebido das alocações, excluindo estornos; não usa o valor integral de pagamento alocado a outras cobranças.
- [x] Somente item único, quantidade um, origem avulsa e sessão correspondente sem revisão pendente permitem apuração informativa.
- [x] Pacotes, mensalidades, múltiplos itens, cancelamentos, correções e snapshots incompatíveis têm restrições explícitas e nenhum direito presumido.
- [x] Consulta não grava efeitos nem retorna conteúdo clínico; integração cobre parcial, quitação, estorno, desconto, perfis e repetição.

**Andamento:** consulta interna concluída tecnicamente; 11/11 integrações aprovadas no PostgreSQL, sem efeitos persistidos. Regras em `docs/regras/repasses.md`, evidências no diário. Persistência da apuração, idempotência de lançamentos, rateio e liquidação continuam em T-5.9; progresso principal permanece 37/55 (67,3%).

##### T-5.9c — Persistir apuração avulsa com histórico e idempotência

**Descrição:** Registrar versões imutáveis do direito recebido de uma base avulsa compatível, com posição anterior e assinatura dos movimentos conferidos. Calcular o delta sem liquidar valores; estornos geram redução rastreável do direito.

**Arquivos/pastas:** `prisma/migrations/20261111000100_apuracao_repasses/`, `prisma/schema.prisma`, `src/modules/financeiro/application/repasses/`, `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.9a/b e auditoria financeira de T-5.1.

- [x] Conferência e comando revalidam autorização e base na transação com lock do razão.
- [x] Mesmo pedido reutiliza o resultado; chave divergente, conferência antiga e revisão concorrente são recusadas.
- [x] Histórico preserva snapshot/origem, posição recebida, direito e delta, inclusive zero e negativo.
- [x] Constraints/triggers impedem valores forjados, quebra de sequência, edição/exclusão e ausência de auditoria atômica.
- [x] Integração verifica parcelas, estorno, concorrência, permissões, rollback e proteções SQL, sem liquidar repasses ou alterar a prévia.

**Andamento:** apuração avulsa persistida concluída tecnicamente, com conferência/registro/histórico internos, migration, guards SQL e auditoria atômica. Aprovadas 25 integrações de apuração/base e 30 de regressão de preços/pagamentos, com saída 0; check completo aprovado. Sem endpoint, interface, liquidação ou migração da prévia. Evidências no diário e regras em `docs/regras/repasses.md`. T-5.9 permanece aberta para rateios por modalidade, liquidação e acesso do próprio profissional; progresso principal 37/55 (67,3%).

##### T-5.9d — Expor conferência, registro e histórico de apuração pela API

**Descrição:** Integrar os serviços de apuração avulsa a uma rota financeira privada, com consultas estritas, conta esperada e comandos protegidos. Preparar a conferência na aplicação sem iniciar liquidação.

**Arquivos/pastas:** `src/app/api/financeiro/repasses/apuracoes/route.ts`, `src/modules/financeiro/infrastructure/apuracoes-repasse-http.ts`, `tests/e2e/cobrancas.spec.ts`.

**Dependências:** T-5.9b/c e infraestrutura de sessão/CSRF.

- [x] Admin e financeiro atuais autorizados antes de parâmetros/corpo; demais perfis e sessão ausente negados.
- [x] GET de conferência/histórico com consultas estritas, cursor limitado, sem cache ou conteúdo clínico.
- [x] POST exige origem, CSRF, conta esperada, confirmação e limite de corpo; preserva o contrato idempotente interno.
- [x] Conflitos retornam código estável; indisponibilidade não expõe detalhes internos nem é confundida com sucesso.
- [x] Testes HTTP exercitam registro, reenvio, concorrência/conferência antiga, paginação, escopo e permissões, sem screenshots.

**Andamento:** API privada de apuração concluída tecnicamente. Aprovados 16 testes HTTP (oito cenários em duas configurações), check completo, build isolado, standalone e 4/4 testes de produção, incluindo proteção da nova rota sem depender do banco. Sem capturas; regras e evidências em `docs/regras/repasses.md` e no diário. Interface, rateios, liquidação e leitura própria do profissional permanecem em T-5.9; progresso principal 37/55 (67,3%).

##### T-5.9e — Integrar conferência e histórico de repasses à interface

**Descrição:** Selecionar cobrança na lista financeira paginada, conferir direito acumulado e delta, revisar/confirmar registro e consultar histórico, preservando pedido incerto e conta original.

**Arquivos/pastas:** `src/app/financeiro/repasses/`, `src/modules/financeiro/infrastructure/repasses-pagina.ts`, navegação e `tests/e2e/cobrancas.spec.ts`.

**Dependências:** T-5.9d e skill de frontend aplicável.

- [x] Admin/financeiro acessam navegação e página; demais perfis não recebem dados financeiros.
- [x] Lista paginada identifica cobrança, paciente e vencimento; detalhe mostra profissional/serviço, posição anterior, direito e delta sem somar versões.
- [x] Revisão e confirmação usam assinatura/revisão conferidas, preservam corpo/chave/conta após resposta incerta e exigem nova conferência após conflito.
- [x] Histórico paginado, restrições, vazio, carregamento, erro, sucesso e retomada têm tratamento explícito.
- [x] Perda de acesso oculta dados; teclado e layout de 320 a 1440 px são verificados por DOM/medidas, sem capturas por preferência do usuário.

**Andamento:** tela integrada e concluída tecnicamente, com 14/14 testes de interface, check final, build isolado, standalone e 5/5 smokes de produção aprovados. Layout/teclado verificados por DOM de 320 a 1440 px e fonte ampliada, sem capturas. Prévia Tailscale atualizada com a migration pendente, aplicação reiniciada preservando ambiente/banco/credenciais, login e tela estáveis. Evidências e limites em `docs/homologacao/repasses-ui.md`. Rateios, liquidação e leitura própria do profissional continuam na tarefa principal; progresso 37/55 (67,3%).

##### T-5.9f.1 — Calcular saldo e plano de liquidação por profissional

**Descrição:** Calcular o saldo líquido de posições atuais de um mesmo profissional, considerando alocações anteriores de liquidação e estornos já reapurados. Identificar créditos, ajustes negativos, compensação sem desembolso e limite por pagamento, sem executar compensação ou pagamento.

**Arquivos/pastas:** `src/modules/financeiro/domain/repasses/liquidacao.ts`, `tests/unit/repasses/liquidacao.test.ts`, `docs/regras/repasses.md`.

**Dependências:** T-5.9a/c. A futura conferência persistida deverá carregar a composição completa e autorizada do profissional; não aceitar posições monetárias do navegador.

- [x] Posições estritas em centavos e do mesmo contexto; cobrança/apuração duplicada, assinatura incompatível ou apuração desatualizada recusadas.
- [x] Saldo é direito atual menos total alocado em liquidações anteriores; somas inteiras preservam créditos e ajustes negativos.
- [x] Saldo negativo ou compensação não cria ressarcimento/pagamento automático; estados distinguem desembolso, compensação pendente, zero e limite excedido.
- [x] Plano determinístico e imutável; limite não trunca nem divide pagamentos silenciosamente.
- [x] Testes cobrem estorno após pagamento, compensação entre bases, reprocessamento matemático, limites e conservação do saldo.

**Continuidade:** T-5.9f.2 deverá preparar a representação persistida de liquidações/alocações e consultar as posições completas no banco, garantir assinatura atual e conferir o saldo; T-5.9f.3 deverá persistir liquidação/itens assinados e vínculo único com despesas/caixa, com confirmação explícita, auditoria e idempotência. Rateios de pacotes/mensalidades continuam com política própria, sem presunção de aprovação comercial.

**Andamento:** contrato matemático concluído tecnicamente, com 88 testes unitários aprovados em três arquivos. Sem liquidação registrada, API ou alteração na prévia. O plano não autoriza compensação e depende de composição completa obtida pelo servidor. Regras em `docs/regras/repasses.md`; evidências e verificação estática no diário. T-5.9 segue aberta e progresso principal permanece 37/55 (67,3%).

##### T-5.9f.2 — Conferir posições persistidas para liquidação

**Descrição:** Preparar a representação imutável de liquidações e consultar as últimas apurações do profissional com alocações anteriores. Revalidar fontes também nas posições zeradas antes de excluí-las da composição; não ignorar ajustes negativos.

**Arquivos/pastas:** `prisma/migrations/20261111000200_liquidacao_repasses/`, `prisma/schema.prisma`, `src/modules/financeiro/application/repasses/liquidacoes.ts`, `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.9c/f.1.

- [x] Consulta autorizada por clínica/profissional, com lock financeiro e apurações atuais.
- [x] Composição inclui todos os saldos pendentes e fontes alteradas, inclusive bases antes zeradas; excesso de mil posições bloqueia, sem truncar.
- [x] Assinatura inclui posições e liquidação anterior; valores obtidos somente do banco e conferidos com o domínio.

##### T-5.9f.3 — Registrar liquidação e compensações com despesas atômicas

**Descrição:** Registrar a liquidação declarada do profissional com itens assinados, confirmação/referência de conferência e compensação explícita quando houver ajustes. Vincular desembolso a uma despesa e baixa novas na mesma transação; compensação sem desembolso não cria despesa zero.

**Arquivos/pastas:** migration/modelo de T-5.9f.2, `src/modules/financeiro/domain/repasses/comandos-liquidacao.ts`, serviços de despesas/repasses e testes financeiros.

**Dependências:** T-5.9f.2, T-5.8b/c.

- [x] Pedido/revisão/assinatura conferidos; repetição retorna o registro original e conflito não cria despesa.
- [x] Liquidação positiva cria um vínculo único de despesa/baixa, com método e data declarados; valor vem do saldo, não do navegador.
- [x] Ajustes negativos entram na composição com confirmação/motivo explícitos; negativo residual ou limite excedido impedem registro.
- [x] SQL revalida composição, sequência, autor, saída e auditoria atômica; histórico imutável e paginado.
- [x] Integração cobre estorno após liquidação, compensação zero, concorrência, rollback, permissões e caixa sem contagem duplicada.

**Andamento:** T-5.9f.2/f.3 concluídas tecnicamente no serviço interno, com migration aditiva, conferência completa e vínculo atômico com despesas/caixa. Regressão: 59 integrações financeiras, 30 de preços/pagamentos, 88 unitários e quatro cenários HTTP de despesas aprovados. Regras e limites em `docs/regras/repasses.md`; evidências no diário. Ainda faltam API/interface de liquidação, rateios e visão do próprio profissional. T-5.9 permanece aberta; progresso principal 37/55 (67,3%).

##### T-5.9f.4 — Expor API privada de liquidação dos repasses

**Descrição:** Disponibilizar conferência e histórico por profissional e registro explícito de liquidação, preservando os comandos internos e sua transação atômica. Não incluir transferência bancária ou interface nesta tarefa.

**Arquivos/pastas:** `src/app/api/financeiro/repasses/liquidacoes/route.ts`, `src/modules/financeiro/infrastructure/liquidacoes-repasse-http.ts`, testes HTTP e produção.

**Dependências:** T-5.9f.2/f.3, autenticação e proteção de mutações financeiras.

- [x] GET estrito por tipo/profissional/cursor, sem parâmetros duplicados, com sessão e perfil verificados antes da entrada.
- [x] POST exige origem, CSRF, conta esperada, confirmação, comando estrito e corpo limitado; envelope não altera idempotência.
- [x] Conflitos de saldo/fonte/revisão retornam 409; respostas privadas e indisponibilidade sem detalhes internos.
- [x] Testes HTTP cobrem desembolso, compensação sem despesa, concorrência, rollback, replay, autorização e paginação; smoke do artefato nega acesso anônimo.

**Andamento:** API concluída tecnicamente, com dez testes HTTP e seis smokes de produção aprovados, check integral, lint focal final, build/standalone e proteção anônima na prévia. Sem migration ou dados financeiros de teste na demonstração. Evidências no diário. Próxima etapa T-5.9f.5; T-5.9 permanece aberta.

##### T-5.9f.5 — Revisar e registrar liquidação na interface

**Descrição:** Integrar a API de liquidação à área de repasses, com seleção de profissional, plano completo, revisão explícita, referência de conferência, pagamento declarado e compensação motivada. Preservar corpo/chave/conta após resultado incerto e exigir nova conferência após conflitos.

**Arquivos/pastas prováveis:** `src/app/financeiro/repasses/`, componentes financeiros, testes HTTP/DOM e `docs/homologacao/repasses-ui.md`.

**Dependências:** T-5.9e, T-5.9f.4.

- [x] Admin/financeiro consultam saldo e histórico por profissional; demais perfis não recebem os dados.
- [x] Revisão mostra créditos, ajustes, líquido, itens e significado do registro declarado; compensação exige confirmação e motivo.
- [x] Plano sem desembolso não pede método/data; fontes antigas, negativo residual e limite bloqueiam registro com orientação específica.
- [x] Resposta incerta preserva pedido para reenvio; troca de conta oculta dados e exige restaurar a conta original; conflito exige nova conferência.
- [x] Navegação por teclado, nomes extensos, telas estreitas e texto ampliado verificados por DOM, sem capturas; fluxo não duplica despesa/caixa.

**Andamento:** concluída tecnicamente. Nova tela ligada à apuração, com diretório paginado incluindo inativos e revisão/pedido incerto protegidos. Aprovados vinte fluxos UI (dez por configuração Chromium), dez regressões HTTP da API, check integral final, build/standalone e sete smokes de produção; sem capturas. QA e limites em `docs/homologacao/liquidacoes-ui.md`; evidências no diário. Prévia Tailscale consultada sem dados financeiros de teste, seed ou migration. T-5.9 permanece aberta para rateios e visão própria do profissional; progresso principal 37/55 (67,3%).

##### T-5.9g.1 — Consultar o próprio saldo e histórico no serviço interno

**Descrição:** Derivar o profissional exclusivamente da conta atual autorizada para relatório próprio. Consultar saldo conferido e histórico mínimo, sem expor pacientes, composição por cobrança ou dados administrativos de despesas. Não conceder acesso às operações de admin/financeiro.

**Arquivos/pastas:** `src/modules/financeiro/application/repasses/proprio.ts`, testes financeiros/permissões e regras de repasses.

**Dependências:** T-5.9f.2/f.3, escopo próprio da matriz de acesso.

- [x] Perfil clínico, habilitação e vínculo ativos conferidos antes da entrada, após lock e antes do retorno; troca de vínculo durante espera recusa a leitura.
- [x] Entrada estrita não aceita profissional/clínica selecionáveis; clínica e profissional vêm do contexto autenticado.
- [x] Saldo próprio usa as mesmas fontes e alocações; fonte antiga/incompatível ou limite bloqueia valores sem impedir consulta separada do histórico.
- [x] Histórico paginado não retorna IDs de cobranças/pacientes/despesas, assinaturas, autores ou textos administrativos.
- [x] Testes cobrem acesso próprio, isolamento, revogação, vínculo, estorno após liquidação, paginação, revalidação sob lock e ausência de efeitos financeiros.

**Andamento:** serviço interno concluído tecnicamente. Doze integrações focais finais e 520 unitários de permissões/repasses aprovados, check integral com saída 0. Nenhuma nova permissão administrativa, migration, endpoint ou alteração visual; prévia sem efeitos financeiros. Regras e evidências documentadas. Próximas etapas: API própria (T-5.9g.2) e interface (T-5.9g.3). Progresso principal permanece 37/55 (67,3%).

##### T-5.9g.2 — Expor API privada de consulta própria de repasses

**Descrição:** Criar API somente de leitura para saldo apurado e histórico próprios. Derivar escopo da conta atual; não aceitar profissional/clínica na URL ou corpo nem conceder acesso ao financeiro administrativo.

**Arquivos/pastas prováveis:** `src/app/api/financeiro/meus-repasses/route.ts`, adaptador HTTP próprio e testes HTTP/produção.

**Dependências:** T-5.9g.1.

- [x] Sessão/perfil conferidos antes de parâmetros, com consultas estritas, cursor validado e respostas privadas.
- [x] API retorna somente projeções próprias e não oferece mutações; parâmetros repetidos/desconhecidos são recusados.
- [x] Testes HTTP cobrem conta vinculada, perfis/vínculos revogados, projeção, fonte antiga e paginação; smoke protege a rota antes do banco.

**Andamento:** API própria somente leitura concluída tecnicamente, com sete cenários HTTP finais, check integral, lint focal, build/standalone e oito smokes de produção aprovados com saída 0. Diagnóstico e teste da normalização de parâmetro reservado documentados no diário. Prévia verificada por GET/HEAD anônimos e POST 405, sem efeitos financeiros. Sem migration ou interface nova. Próxima etapa T-5.9g.3; progresso principal 37/55 (67,3%).

##### T-5.9g.3 — Integrar Meus repasses à área profissional

**Descrição:** Criar página própria de saldo apurado e histórico, vinculada à navegação profissional, usando a API própria e sem reaproveitar a tela administrativa.

**Arquivos/pastas prováveis:** página de Meus repasses, navegação e testes de interface/DOM.

**Dependências:** T-5.9g.2.

- [x] Profissional consulta somente saldo/histórico próprios, com escopo das apurações registradas explicado.
- [x] Fonte antiga/incompatível orienta conferir com o financeiro sem exibir saldo obsoleto; histórico continua consultável.
- [x] Troca de conta oculta dados; teclado, responsividade e recuperação de consulta verificados sem capturas.

**Andamento:** tela `/meus-repasses` integrada em Minha conta para o escopo clínico próprio. Quatorze testes UI finais (sete por configuração Chromium), sete regressões HTTP, doze integrações, check integral final, build/standalone e nove smokes de produção aprovados com saída 0. Sem capturas, migration ou efeitos financeiros na prévia. Envelope do histórico identifica o próprio profissional para impedir mistura de contextos. QA 13/16 e limitações em `docs/homologacao/meus-repasses-ui.md`; evidências no diário. Conta administrativa da prévia preservada e sem acesso clínico artificial. T-5.9 continua aberta para rateios; progresso principal 37/55 (67,3%).

##### T-5.9h.1 — Calcular rateio cumulativo de composição explícita

**Descrição:** Criar contrato puro de rateio com bases/comissões por unidade e elegibilidade anterior/atual explícitas. Distribuir os recebimentos acumulados sem perder centavos ou redistribuir a parcela de unidades reservadas às elegíveis; derivar direitos/movimentos por unidade e profissional, inclusive após estorno. Sem presumir aprovação comercial ou integrar modalidades à operação nesta subetapa.

**Arquivos/pastas:** `src/modules/financeiro/domain/repasses/rateio.ts`, `tests/unit/repasses/rateio.test.ts` e regras de repasses.

**Dependências:** T-5.9a, contratos de pacote/mensalidade e futura composição conferida no servidor.

- [x] Bases e comissões conservam totais do contrato, sem duplicar comissão fixa; IDs/entradas e limites estritos.
- [x] Distribuição determinística por maiores médias, com critério explícito de desempate, valores inteiros e custo limitado pelo número de unidades.
- [x] Recebimentos parciais são cumulativos/monotônicos para composição e elegibilidade estáveis; estorno e perda de elegibilidade geram ajustes negativos rastreáveis.
- [x] Parcelas reservadas permanecem na composição sem gerar remuneração até elegibilidade explícita.
- [x] Testes cobrem quitação, parcelas, empates, limites, imutabilidade, conservação e comparação com distribuição independente de centavos em casos pequenos.

**Andamento:** cálculo puro concluído tecnicamente, com 132 testes focais aprovados em quatro arquivos (44 novos) e check integral com saída 0. Sem persistência, API, liberação de créditos ou alteração da prévia. Política/composição de origem precisam ser conferidas e aprovadas antes de qualquer integração operacional. Regras e evidências documentadas; T-5.9 permanece aberta e progresso principal 37/55 (67,3%).

##### T-5.9h.2 — Persistir política e composição conferidas de rateio

**Descrição:** Preparar snapshots versionados de política/composição, com aprovação administrativa explícita, autoria/auditoria e vínculo a cobrança/modalidade/unidades. Validar fontes e completude no servidor antes de qualquer integração operacional.

**Arquivos/pastas prováveis:** modelos/migrations de política e composição, serviços de conferência e testes de integração.

**Dependências:** T-5.9h.1 e política comercial validada para cada modalidade.

- [x] Definir e registrar tratamento de créditos não utilizados, faltas, cancelamentos e atribuição do profissional, sem inferir decisão comercial dos estados de agenda.
- [x] Fontes, totais, comissão de snapshot e composição completa são conferidos no banco; nenhum valor de cliente autoriza repasse.
- [x] Política/composição imutáveis, revisões rastreáveis e aprovação explícita antes da integração com apuração/liquidação.
- [x] Troca de profissional, membros ou valores exige tratamento das posições anteriores, sem reinterpretar silenciosamente direitos/pagamentos já registrados.

###### T-5.9h.2a — Registrar política declarada com revisão e auditoria

**Descrição:** Persistir a declaração administrativa de validação das regras suportadas, por clínica/modalidade, sem criar composição ou habilitar rateio operacional. Confirmação/referência obrigatórias, histórico imutável, admin atual para aprovar e admin/financeiro para consultar.

**Arquivos/pastas:** `prisma/migrations/20261111000300_politica_rateio_repasses/`, `prisma/schema.prisma`, contratos/serviços de política e testes financeiros.

**Dependências:** T-5.9h.1 e matriz financeira existente. A composição aprovada e sua integração continuam em T-5.9h.2.

- [x] JSON de regras estrito por modalidade preserva reserva, conferência de faltas/cancelamentos, comissão explícita e quitação integral para liberar créditos do pacote.
- [x] Aprovação exige admin atual antes da entrada e após lock, confirmação literal, referência e predecessora conferida.
- [x] Idempotência retorna o original; concorrência e revisão antiga não criam versão indevida.
- [x] SQL confere regras, assinatura, sequência, autor e auditoria da mesma transação; UPDATE/DELETE recusados.
- [x] Histórico paginado e testes cobrem permissões/revogação, falha de auditoria, comandos SQL inválidos e ausência de efeito no faturamento.

**Andamento:** política declarada versionada concluída tecnicamente no serviço interno. Treze integrações de política e 53 regressões financeiras aprovadas na rodada ampliada de 66, com saídas 0 e banco próprio removido. Regras/assinatura/admin/auditoria são conferidos no banco. Migration aditiva validada apenas em banco isolado; prévia, composição, apuração e faturamento não foram ativados/alterados. Lint, TypeScript e formatação global aprovados; encerramento documentado no diário. T-5.9h.2 continua aberta para composição validada e futura integração.

###### T-5.9h.2b — Comparar direitos entre revisões da composição

**Descrição:** Preparar compensações explícitas por unidade/profissional ao trocar membros, bases, comissões ou atribuição da composição. Comparar posições atuais recalculadas no mesmo recebimento líquido; não reinterpretar direitos do profissional anterior como pertencentes ao novo.

**Arquivos/pastas:** `src/modules/financeiro/domain/repasses/revisao.ts`, `tests/unit/repasses/revisao.test.ts` e regras de repasses.

**Dependências:** T-5.9h.1. Conferência de fontes, aprovação e persistência continuam na tarefa principal.

- [x] Troca de profissional e remoção de unidade preservam compensações negativas dos direitos anteriores.
- [x] Soma de movimentos por unidade/profissional conserva a diferença global; reversão e reservas têm testes.
- [x] Contexto diferente e recebimentos líquidos diferentes são recusados; posições são recalculadas, sem direitos injetados.

**Andamento:** contrato puro concluído tecnicamente; 120 testes unitários de repasses aprovados, incluindo dezesseis casos novos de revisão. Fonte/composição aprovada e persistência continuam pendentes na tarefa principal. Sem efeitos financeiros ou habilitação operacional. Verificação estática e evidências no diário. Esta subdivisão não altera as 55 tarefas principais.

###### T-5.9h.2c — Conferir fontes reais da composição de rateio

**Descrição:** Consultar uma cobrança autorizada e carregar fontes mínimas de pacote ou mensalidade sob o lock financeiro. Conferir estrutura, totais, pagamentos líquidos de estorno, política vigente, snapshot da venda e vínculos reais. Preparar assinatura de reconferência sem aprovar composição ou gerar direito.

**Arquivos/pastas:** `src/modules/financeiro/application/repasses/fontes-rateio.ts`, `tests/integration/cobrancas.test.ts` e regras de repasses.

**Dependências:** T-5.9h.2a e os contratos existentes de pacotes, mensalidades, pagamentos e cobertura.

- [x] Perfil é conferido antes da entrada e após o lock; entrada aceita somente a cobrança e não permite totais/política/clínica injetados.
- [x] Pacote conserva todas as unidades contratadas, inclusive não utilizadas; preço/comissão vêm do snapshot da venda e vínculos ativos preservam reserva, consumo e devolução.
- [x] Mensalidade mostra apenas origens persistidas; ausência de quantidade contratada e comissão fica explícita, sem inferi-las do preço atual ou da quantidade de sessões vinculadas.
- [x] Assinatura determinística muda com pagamento, estorno, revisão da política, cobertura e correção; nenhuma consulta grava eventos/apurações/liquidações.
- [x] Testes reais de PostgreSQL cobrem fontes e permissões; nenhum fluxo operacional é ativado nesta subetapa.

**Andamento:** conferência interna concluída tecnicamente. Dezessete integrações novas e 66 regressões distintas aprovadas em rodadas: 82 casos na ampliada e um cenário de snapshot focal após restaurar a referência de data da fixture. Check integral aprovado com saída 0; evidências e limites no diário. Composição aprovada, sua persistência e integração continuam pendentes na tarefa principal. Sem alteração operacional ou da prévia. Esta subdivisão não altera as 55 tarefas principais.

###### T-5.9h.2d — Persistir composição aprovada de pacotes sem desconto

**Descrição:** Simular e registrar composição integral de um pacote usando unidades estáveis, decisões explícitas de vínculo/elegibilidade, valores derivados do snapshot e revisão administrativa. Conferir fontes novamente sob lock, preservar versões e calcular diferenças entre composições sem gerar repasse operacional.

**Arquivos/pastas:** `prisma/migrations/20261111000400_composicao_rateio_pacotes/`, `prisma/schema.prisma`, contratos/serviços de composição e testes financeiros.

**Dependências:** T-5.9h.2a/b/c; suporte inicial restrito a pacote de um item, sem desconto, com regra por unidade preservada na venda.

- [x] Simulação autorizada mostra composição, valores e diferenças antes da aprovação, sem gravar eventos ou versões.
- [x] Entrada aceita somente referências/decisões e confirmação administrativa; valores e profissionais são derivados e conferidos no SQL.
- [x] Composição cobre todas as unidades e vínculos atuais, com identidade estável; reserva não vira elegibilidade e unidade sem uso conserva sua parcela.
- [x] Aprovação exige admin atual, fontes/predecessora conferidas, idempotência e auditoria obrigatória na mesma transação; revisões não alteram registros anteriores.
- [x] SQL impede alterações/exclusões, snapshot forjado, vínculos omissos/inválidos e aprovação sem auditoria nova correspondente.
- [x] Histórico paginado, revogação durante espera, correção/devolução, arredondamento por unidade e limite de quinhentas unidades têm testes.
- [x] Aprovação vigente nas fontes acompanha a última composição e deixa de ser atual quando as fontes mudam, sem modificar o próprio hash ao aprovar.

**Andamento:** composição de pacotes concluída tecnicamente no serviço interno, com simulação, versões imutáveis e aprovação atual reconferida. Vinte e dois cenários novos de composição/compatibilidade aprovados em rodadas; regressões de fontes/política/repasses, trinta integrações de preços/pagamentos e 148 unitários aprovados. Check integral inicial e final com saída 0. Rotinas de limpeza dos testes preservam a nova FK, verificadas com rollback em banco próprio. Evidências e contagens sem duplicação no diário. Sem migration ou efeitos financeiros na prévia. Composição mensal, integração com apuração/liquidação e interfaces continuam pendentes. Esta subdivisão não altera as 55 tarefas principais.

##### T-5.9h.3a — Apurar posições de pacotes a partir da composição aprovada

**Descrição:** Registrar posições e diferenças por unidade/profissional em uma composição aprovada atual. Derivar o movimento contra a última composição efetivamente apurada, mantendo seu recebido histórico. Conferir cálculo no domínio e SQL, com sequência/idempotência/auditoria, sem ainda liquidar ou publicar saldo operacional.

**Arquivos/pastas:** `prisma/migrations/20261111000500_apuracao_rateio_pacotes/`, `prisma/schema.prisma`, `src/modules/financeiro/application/repasses/apuracoes-pacotes.ts`, contratos/auxiliares do domínio, testes unitários e financeiros.

**Dependências:** T-5.9h.1 e T-5.9h.2d. Liquidação e exposição em APIs/interfaces próprias continuam como integração posterior.

- [x] Composição mais recente é reconstruída das fontes no banco; hash informativo de conferência não substitui sua validação econômica.
- [x] Delta usa a última posição realmente apurada, preserva recebimento histórico e ignora revisões intermediárias que nunca entraram no razão.
- [x] Diferenças por unidade/profissional conservam o total; devolução aprovada preserva a posição negativa do profissional anterior.
- [x] Reenvio, concorrência, confirmação e predecessora impedem duplicidade; mesma composição não gera uma nova apuração por chave diferente.
- [x] Admin/financeiro atuais são revalidados após lock; dados/valores externos e perfis clínicos/recepção não autorizam lançamento.
- [x] SQL recalcula transição/assinatura, preserva versões imutáveis e exige auditoria nova correspondente na mesma transação.
- [x] Histórico paginado, compatibilidade das limpezas de teste e equivalência de centavos entre SQL/domínio têm validação em PostgreSQL isolado.

**Andamento:** apuração interna de pacotes concluída tecnicamente. Dezessete cenários novos, equivalência SQL/domínio em 230 pares, regressão ampliada de 122 integrações, rodada final focal de dezoito e trinta regressões de preços/pagamentos aprovadas com saída 0, sem contar repetições como cenários adicionais. 160 unitários e check integral aprovados. Evidências e fronteira operacional no diário. Sem rota, interface, liquidação, saldo publicado ou migration na prévia. Esta subdivisão não altera as 55 tarefas principais.

##### T-5.9h.3b — Integrar pacotes ao saldo, liquidação e consulta própria

**Descrição:** Somar a última posição apurada de pacotes ao saldo profissional, preservando origem e alocações de liquidações anteriores. Usar o serviço/API/tela existentes para pagamento, compensação e caixa, com validação independente de fontes e proteção do extrato próprio.

**Arquivos/pastas:** `prisma/migrations/20261111000600_liquidacao_rateio_pacotes/`, domínio de liquidação, projeção de apuração de pacotes, tela de composição do saldo e testes financeiros/web.

**Dependências:** T-5.9h.3a e T-5.9f/g. Mantém declaração de pagamento e confirmação de compensação existentes; não executa transferência bancária.

- [x] Posições distinguem pacote de avulsa e descontam alocações anteriores da mesma origem; itens legados continuam legíveis sem reescrita.
- [x] Profissional removido continua com ajuste negativo, inclusive após transição posterior que já não o mencione.
- [x] Fontes/apurações desatualizadas bloqueiam pagamento mesmo quando o saldo anterior era zero; origem dupla na mesma cobrança é recusada.
- [x] Pagamento, compensação total/parcial, repetição/concorrência e rollback de auditoria preservam saída única e caixa consistente.
- [x] API/tela existentes aceitam pacote identificado e a consulta própria preserva autorização e projeção mínima.
- [x] Integrações, regressão HTTP/UI sem imagens, check e artefato de produção comprovam a entrega sem alterar a prévia persistente.

**Andamento:** integração concluída tecnicamente: pacotes no saldo/liquidação, origem na tela/API, ajustes preservados, caixa e extrato próprio. 135 cenários de repasses validados em rodadas (134 da ampliada e cenário focal corrigido), 47 integrações conjuntas de inadimplência/preços/pagamentos, 288 unitários e quarenta cenários/configurações web distintos aprovados; quatro casos web finais de pacote passaram após corrigir interação recolhível do teste. Check integral final, build/standalone e nove smokes de produção aprovados. Evidências e contagens sem repetição no diário. Prévia persistente preservada. Principal permanece aberta para condições/composição/apuração mensal e interfaces de composição/apuração de pacotes. Esta subdivisão não altera as 55 tarefas principais.

###### T-5.9h.2e — Preparar contrato puro das condições mensais

**Descrição:** Declarar condições por contrato/competência, quantidade e orçamento mensal explícito, e validar composição completa sem inferir agenda/preço atual. Entrega de Lorentz, revisada pelo coordenador; sem persistência ou aprovação comercial real.

**Arquivos/pastas:** `domain/repasses/condicoes-mensais.ts`, `tests/unit/repasses/condicoes-mensais.test.ts`, `docs/regras/condicoes-repasse-mensal.md`.

**Dependências:** T-5.9h.1 e contratos de mensalidade existentes; serviço/SQL/auditoria serão etapas posteriores.

- [x] Origem, valores, somas, quantidade e orçamento coerentes são validados estritamente; reservas não perdem sua parcela.
- [x] Regra fixa/percentual incide sobre o orçamento mensal total declarado, sem multiplicação por unidade ou preço vigente presumido.
- [x] Trinta e sete testes focais do agente e a rodada conjunta de unitários foram aprovados; não habilita operação financeira.

###### T-5.9h.2f — Registrar condições mensais por competência com auditoria

**Descrição:** Persistir declaração administrativa de quantidade e orçamento mensal total, conferindo origem real, política vigente e revisão anterior sem inferir condições pela agenda. Não habilita composição/apuração/liquidação mensal.

**Arquivos/pastas:** `application/repasses/condicoes-mensais.ts`, `domain/repasses/declaracao-mensal.ts`, `prisma/schema.prisma`, migration `20261111000700_condicoes_repasses_mensais`, testes unitários e `tests/integration/cobrancas.test.ts`.

**Dependências:** T-5.9h.2a/c/e e emissão mensal existente.

- [x] Conferência e simulação autorizadas usam origem e política reais, sem gravação implícita.
- [x] Declaração exige administrador, confirmação explícita, assinatura e predecessora, com versões imutáveis, idempotência e auditoria atômica.
- [x] Banco recusa snapshots divergentes, mutação e ausência de auditoria; orçamento fixo não é multiplicado pela quantidade.
- [x] Testes críticos, regressões e verificações globais aprovados em ambiente isolado; prévia preservada.

**Etapas seguintes:** consumir a declaração na conferência genérica de fontes, persistir composição mensal e apurar transições/estornos antes de integrar saldo e liquidação. Esta subdivisão não altera as 55 tarefas principais.

**Andamento:** concluída tecnicamente a declaração persistida: 13 cenários próprios dentro de 82 integrações selecionadas, 47 regressões adicionais, 304 unitários e nove smokes de produção aprovados. Check integral e build/standalone aprovados. Migração somente em banco efêmero. Composição/apuração mensal continuam pendentes; consumo das condições na conferência genérica concluído em T-5.9h.2g. Principal T-5.9 permanece aberta.

###### T-5.9h.2g — Conferir condições mensais na fonte de rateio

**Descrição:** Consumir a última declaração da cobrança na conferência genérica, reconstruindo origem/snapshot/assinatura com a política atual. Preservar orçamento mensal explícito, sem convertê-lo em comissão de venda por sessão.

**Arquivos/pastas:** `application/repasses/fontes-rateio.ts`, `tests/integration/cobrancas.test.ts`, `docs/regras/condicoes-repasse-mensal.md`.

**Dependências:** T-5.9h.2f e conferência de fontes existente.

- [x] Declaração válida fornece quantidade e orçamento mensal; ausência ou desatualização mantém os bloqueios explícitos.
- [x] Revisões e recebimentos mudam a assinatura da conferência; outra competência não herda condições.
- [x] Política atual e dados autoritativos são reconstruídos; histórico anterior permanece preservado.
- [x] Integrações e verificações de código aprovadas; nenhuma composição/apuração/despesa é criada pela consulta.

**Próximo passo:** composição mensal persistida com unidades estáveis, conferência de vínculos e divisão explícita do orçamento antes de apuração e liquidação. A tarefa principal T-5.9 permanece aberta.

**Andamento:** concluída tecnicamente a conferência: 86 cenários selecionados aprovados e um cenário adicional de excesso de vínculos aprovado separadamente (87 distintos). Log da checagem integral anterior registra lint, tipos e formatação aprovados. Lint focal e TypeScript finais aprovados, saída 0; nenhuma alteração visual ou operação na prévia.

###### T-5.9h.2h — Persistir composição mensal com orçamento e unidades explícitos

**Descrição:** Registrar composição por cobrança/competência a partir da última declaração conferida. O administrador declara base/comissão de cada unidade e vínculos/elegibilidade; somas conservam o orçamento mensal. Identidades dos slots permanecem estáveis entre revisões.

**Arquivos/pastas:** `domain/repasses/composicao-mensal.ts`, `application/repasses/composicoes-mensais.ts`, schema e migration `20261112000100_composicao_rateio_mensal`, testes unitários e de integração financeiros.

**Dependências:** T-5.9h.2f/g; apuração e liquidação mensais são etapas posteriores.

- [x] SQL reconstrói origem, condições, política, recebimento, versões e vínculos da mesma clínica/competência, sem aceitar valores derivados pelo cliente.
- [x] Decisões cobrem todas as unidades e vínculos atuais; base/comissão explícitas conservam os totais e reservas sem uso.
- [x] Aprovação exige administrador atual, confirmação, predecessora e auditoria na mesma transação; histórico imutável e reenvio idempotente.
- [x] IDs estáveis, limites, concorrência, permissões e falsificação SQL validados; não gera despesa ou saldo liquidável mensal.

**Andamento:** composição interna concluída tecnicamente: 17 cenários próprios aprovados, incluindo assinatura SQL canônica, correção compensada, idempotência, limites e histórico. Rodadas coordenadas aprovaram 466 unitários e 151 integrações distintas. Check integral, verificações focais finais, build/standalone e nove smokes HTTP aprovados. Não habilita apuração/liquidação mensal. Nenhuma aprovação comercial real ou migration na prévia é presumida.

###### T-5.9h.2i — Apurar e liquidar repasses mensais com posições históricas

**Descrição:** Registrar transições entre a última composição efetivamente apurada e a composição atual; ratear bases mensais distintas por maiores médias e integrar saldo/liquidação/caixa/extrato próprio.

**Arquivos/pastas:** `domain/repasses/apuracao-mensal.ts`, `application/repasses/apuracoes-mensais.ts`, schema, migration `20261112000200_apuracao_liquidacao_mensal`, domínio de liquidação, testes financeiros.

**Dependências:** T-5.9h.2h; declaração e composição mensais conferidas.

- [x] SQL e domínio concordam no rateio ponderado, nos centavos e nas transições; revisão intermediária não substitui a última posição apurada.
- [x] Fonte/snapshot/predecessora/assinatura/auditoria nova são exigidos no banco; replay e concorrência não duplicam direito.
- [x] Saldo distingue mensalidade de avulsa/pacote e preserva ajustes de estorno ou comissão reduzida após pagamento, com limite histórico conferido.
- [x] Desembolso gera uma despesa/baixa; consulta própria não expõe composição alheia e perfil é revalidado após lock.

**Andamento:** dez integrações focais aprovadas; cenários completos delegados em validação, sem fechamento de T-5.9/T-5.11 ou aceite operacional presumido.

###### T-5.9h.2j — Operar condições, composição e apuração mensal pela interface

**Descrição:** Expor APIs privadas e tela com política mensal, declaração contratual, unidades/valores explícitos, simulação, confirmação, apuração e três históricos; sem cálculo de direitos no cliente.

**Arquivos/pastas:** `infrastructure/mensalidades-repasses-http.ts`, `app/api/financeiro/repasses/mensalidades/`, `app/financeiro/repasses/mensalidades/`, testes HTTP de fronteira.

**Dependências:** T-5.9h.2i e autorizações existentes.

- [x] Administrador aprova política/declaração/composição; financeiro pode conferir, simular e apurar conforme a política de acesso.
- [x] API confere identidade antes dos parâmetros; conta esperada, origem, CSRF e limite específico para até mil unidades são preservados.
- [x] Confirmações explícitas e reenvio do mesmo pedido após falha incerta; histórico usa fuso da clínica e metadados técnicos não são despejados na tela.
- [x] Check/build/smokes e integração coordenada final registrados; teste natural de uso fica com o usuário, sem fotos.

###### T-5.9h.4 — Disponibilizar tela de composição e apuração de pacotes

**Descrição:** Conferir fontes, declarar slots, simular e aprovar composição, registrar apuração e consultar históricos usando serviços existentes. Administrador aprova composição; financeiro conserva a permissão existente de apurar.

**Arquivos/pastas:** `app/financeiro/repasses/pacotes/`, APIs e adaptadores HTTP de composições/apurações de pacotes, testes unitários HTTP.

**Dependências:** composição/apuração/liquidação de pacotes já persistidas.

- [x] Consultas e mutações protegidas antes dos parâmetros; CSRF/conta esperada e headers privados existentes são preservados.
- [x] Simulação, confirmação explícita, histórico, reenvio idempotente e recuperação de conflitos integrados sem cálculo monetário no cliente.
- [x] Metadados técnicos não necessários à decisão ficam fora da apresentação e acesso financeiro acompanha as políticas existentes.
- [x] Código/tipos/rotas compiladas verificados; teste visual e de uso fica com o usuário, sem fotos.

#### T-5.10 — Emitir recibos e acompanhar inadimplência

**Descrição:** Gerar PDF de recebimento, consultar atrasos e adicionar filtros por paciente, profissional, período e método.

**Arquivos/pastas prováveis:** `src/modules/financeiro/ui/`, `src/modules/financeiro/application/recibos/`, `src/workers/`.

**Dependências:** T-5.3, T-5.7, T-1.6.

**Critérios de aceite:**

- [x] Recibo corresponde ao valor recebido/alocado e identifica paciente/pagador/profissional conforme modelo validado.
- [x] Cancelamento/estorno mantém documento anterior identificado como invalidado quando necessário.
- [x] Lista de atrasos usa data local, exclui saldo quitado e não envia cobrança externa.

**Situação atual (15/11/2026):** modelo documental de recibo (T-5.10b), prévia PDF interna (T-5.10b.1) e
download privado com situação de estorno (T-5.10b.2) concluídos tecnicamente; subtarefas de API/tela de
inadimplência (T-5.10a) concluídas. Rodada focada de integração de recibos/documentos/inadimplência
(`tests/integration/recibos-documentos`, `tests/integration/liberacoes-recibos`, `tests/integration/inadimplencia`):
**3 arquivos / 45 testes aprovados**, EXIT 0. Fronteiras operacionais (emissão documental/fiscal,
aprovação D-16) permanecem pendentes.

##### T-5.10a — Preparar domínio e consulta exclusiva de inadimplência

**Descrição:** Selecionar cobranças vencidas com saldo líquido positivo no dia civil da clínica, com paginação/filtro por paciente e autorização transacional. Entrega de Pascal revisada pelo coordenador, sem envio externo ou nova interface.

**Arquivos/pastas:** domínio/serviço `inadimplencia.ts`, testes unitários/de integração próprios e `docs/regras/inadimplencia.md`.

**Dependências:** T-5.3 e contratos de data/saldo existentes.

- [x] Vence hoje não é atraso; saldo quitado/cancelado/zero fica excluído e estorno reabre somente a alocação correspondente.
- [x] Data/fuso/saldo vêm do servidor, perfil é revalidado após lock e cursor pertence ao mesmo recorte elegível.
- [x] Quarenta e três unitários e dezessete integrações do agente foram aprovados; correção de teardown/tipos e rodada conjunta de 47 integrações confirmadas.

##### T-5.10a.1 — Expor consulta privada de inadimplência

**Descrição:** Disponibilizar GET paginado, com paciente opcional, sessão/permissão antes de parâmetros, DTO mínimo e erros seguros. Entrega de Pascal revisada pelo coordenador.

**Arquivos/pastas:** `infrastructure/inadimplencia-http.ts`, `app/api/financeiro/inadimplencia/route.ts`, `tests/unit/inadimplencia-http.test.ts`, `tests/e2e/production.spec.ts`.

**Dependências:** T-5.10a e autenticação HTTP existente.

- [x] Somente admin/financeiro consulta; parâmetros extras, repetidos ou UUIDs inválidos são recusados após autorização.
- [x] Respostas privadas não armazenáveis e mensagens fixas preservam isolamento e paginação do serviço.
- [x] Contrato HTTP e rota compilada validados; interface e filtros adicionais continuam pendentes.

##### T-5.10a.2 — Disponibilizar tela de inadimplência

**Descrição:** Consultar a API existente com filtro por paciente, cursor, fuso/data de referência, saldo e atraso por cobrança, sem calcular regras no cliente ou buscar conteúdo clínico.

**Arquivos/pastas:** `app/financeiro/inadimplencia/`, link em Cobranças e documentação própria.

**Dependências:** T-5.10a.1.

- [x] Página exige acesso financeiro e oferece estados de consulta, vazio, falha, sessão expirada e continuação sem atualização periódica.
- [x] Cursor recusado reinicia uma vez com aviso, preservando filtro; valores antigos são descartados e nenhuma causa falsa é inferida.
- [x] Tipos/código e proteção da rota compilada validados; uso e apresentação ficam para teste natural do usuário.

##### T-5.10b — Preparar contrato documental do recibo interno

**Descrição:** Representar original e invalidação de recibo financeiro com identidade/alocações múltiplas, preservando numeração existente e decisões documentais pendentes de D-16. Entrega de Lorentz revisada pelo coordenador; não é emissão PDF/fiscal.

**Arquivos/pastas:** `domain/recibos/modelo.ts`, `tests/unit/recibos-modelo.test.ts`, `docs/regras/recibos.md`.

**Dependências:** T-5.3 e decisão D-16 para futura emissão operacional.

- [x] Referência REC existente e soma de alocações/pagamento são preservadas; não inventa rateio entre beneficiários/profissionais.
- [x] Estorno precisa corresponder ao pagamento/clínica; original permanece imutável e aprovação documental real não é presumida.
- [x] Quarenta e seis unitários do agente e rodada conjunta foram aprovados; PDF/download/persistência ficam pendentes.

##### T-5.10b.1 — Gerar prévia PDF interna a partir do modelo documental

**Descrição:** Produzir bytes PDF paginados em memória, preservando referência REC, centavos, alocações e situação de estorno. Não emitir novo número ou alegar aprovação fiscal/documental.

**Arquivos/pastas:** `application/recibos/pdf.ts`, `tests/unit/recibos-pdf.test.ts`, `docs/regras/recibos-pdf.md`.

**Dependências:** T-5.10b. Emissão operacional depende dos snapshots e fontes documentais persistidas e validação D-16.

- [x] PDF preserva valores e referência, sinaliza prévia interna em todas as páginas e apresenta estorno correspondente sem alterar o original.
- [x] Texto PT-BR, quebra/paginação e Unicode não suportado tratados explicitamente; identidade e valores nunca são truncados silenciosamente.
- [x] Testes de bytes/metadados/paginação/validação aprovados sem imagem; componente não é confundido com emissão/download operacional.

##### T-5.10a.3 — Filtrar inadimplência por profissional, período e método

**Descrição:** Aplicar filtros antes do limite e da validação do cursor, preservando atraso/saldo líquido e isolamento. Método identifica alocação não estornada, sem atribuir forma de pagamento futura.

**Arquivos/pastas:** domínio/consulta/HTTP/página de inadimplência e testes próprios.

**Dependências:** T-5.10a.2.

- [x] Regras de datas, profissional e método compartilhadas entre API/serviço; UI não calcula saldo nem dias de atraso.
- [x] Cursor usa o mesmo recorte completo; ausência de método inclui cobranças ainda sem pagamento, e joins não duplicam dívida.
- [x] Integrações corrigidas e verificações coordenadas aprovadas; controle de data da fixture não afrouxa o início futuro de contrato.

##### T-5.10b.2 — Preservar documento interno e oferecer download com situação de estorno

**Descrição:** Conferir origem completa no banco e declaração explícita de emitente/pagador/profissionais, preservar snapshot/bytes/hash originais e apresentar invalidação por estorno no download atual.

**Arquivos/pastas:** `domain/recibos/documentos.ts`, `application/recibos/documentos.ts`, HTTP/rotas/página de recibos, modelo `DocumentoRecibo`, migration `20261112000300_documentos_recibos`.

**Dependências:** T-5.10b.1. D-16 continua pendente para emissão documental/fiscal definitiva.

- [x] Identidade REC existente, alocações e fontes profissionais reais conferidas; cliente não fornece original/PDF nem autorização fiscal.
- [x] Declaração administrativa idempotente e imutável com auditoria transacional; download privado revalida perfil e integridade.
- [x] Estorno sinalizado sem sobrescrever original/bytes históricos; nenhum número novo ou transferência é criado.
- [x] Integrações e verificações finais conjuntas registradas; interface fica para teste natural. PDF permanece prévia interna até aprovação documental real.

#### T-5.11 — Validar financeiro de ponta a ponta

**Descrição:** Integrar telas e exercitar recebimento, cobertura, repasse e caixa sem dados reais.

**Arquivos/pastas prováveis:** `tests/integration/financeiro/`, `tests/e2e/financeiro/`, `docs/homologacao/`.

**Dependências:** T-5.8, T-5.9, T-5.10.

**Critérios de aceite:**

- [x] Cenários cobrem sessão avulsa, pacote, mensalidade, parcial, estorno e inadimplência.
- [x] Testes conciliam cobrança, pagamento, saldo, caixa e repasse sem soma duplicada.
- [x] Profissionais e recepção não acessam despesas/repasses de terceiros via URL ou API.

### Fase 6. Dashboard e relatórios

#### T-6.1 — Definir indicadores e consultas agregadas

**Descrição:** Documentar fórmulas, datas de referência e exclusões; criar consultas eficientes sem texto clínico.

**Arquivos/pastas prováveis:** `src/modules/relatorios/domain/`, `docs/regras/indicadores.md`.

**Dependências:** T-3.9, T-5.11.

**Critérios de aceite:**

- [x] Recebido usa data do pagamento líquido de estorno; faturado usa emissão/competência e é exibido separadamente.
- [x] Faltas = faltou/(compareceu+faltou); ocupação = minutos reservados elegíveis/minutos disponíveis líquidos de bloqueio, sem dupla contagem.
- [x] Pacientes ativos têm critério explícito, inicialmente vínculo ativo e sessão nos últimos 90 dias; denominador zero resulta em indisponível, não divisão por zero.

#### T-6.2 — Criar dashboard por perfil

**Descrição:** Exibir faturamento, recebimentos, faltas, ocupação, pacientes ativos e sessões por profissional em período.

**Arquivos/pastas prováveis:** `src/app/dashboard/`, `src/modules/relatorios/ui/`.

**Dependências:** T-6.1, T-0.4.

**Critérios de aceite:**

- [x] Admin/financeiro têm métricas financeiras autorizadas; recepção vê somente operação; profissionais veem escopo próprio.
- [x] Cards apresentam período e definição resumida; filtros não ampliam escopo.
- [x] Layout mobile acessível e estados vazio/erro/carregamento presentes.

**Observação (15/11/2026):** revisão por código da interface (`tests/unit/dashboard-ui.test.ts`) com estados de
carregamento (`role="status"` + `aria-busy`), erro (`role="alert"` + retry), vazio por período sem
sessões e sem movimentos financeiros, grade responsiva (640/1024), rótulos/foco visível e consulta
sem cache público. Teste natural em navegador/mobile e aceite humano continuam pendentes.

#### T-6.3 — Exportar relatórios operacionais e financeiros

**Descrição:** Criar CSV/PDF com filtros, geração assíncrona limitada e download privado.

**Arquivos/pastas prováveis:** `src/modules/relatorios/application/`, `src/workers/`, `tests/integration/relatorios/`.

**Dependências:** T-6.1, T-1.6.

**Critérios de aceite:**

- [x] CSV neutraliza fórmulas e usa formato compatível com pt-BR.
- [x] Exportação respeita mesmas políticas de tela, sem prontuário e NotaPrivada.
- [x] Resultado expira e é auditado; totais conferem com fixtures de estorno e remarcação.

#### T-6.4 — Conferir indicadores com dados controlados

**Descrição:** Criar cenários de reconciliação e verificar consultas/índices em volume representativo.

**Arquivos/pastas prováveis:** `tests/integration/relatorios/`, `docs/homologacao/indicadores.md`.

**Dependências:** T-6.2, T-6.3.

**Critérios de aceite:**

- [x] Contagens não duplicam linhas por joins de pagamento ou profissionais.
- [x] Sessão remarcada original não infla comparecimento nem receita.
- [x] Relatório de desempenho e divergências tem evidências e ação corretiva.

### Fase 7. Segurança/LGPD, testes e deploy

#### T-7.1 — Formalizar inventário e política de retenção

**Descrição:** Mapear finalidades, bases legais, operadores, categorias, guarda, bloqueio legal e tratamento de menores.

**Arquivos/pastas prováveis:** `docs/seguranca/lgpd/`, `docs/homologacao/`, `prisma/migrations/`.

**Dependências:** T-0.3, T-4.6, T-5.11.

**Critérios de aceite:**

- [x] Responsáveis clínicos/jurídicos aprovam retenção por categoria e documentos aplicáveis. **Aprovação confirmada pelo usuário em 23/11/2026.**
- [x] Política inclui NotaPrivada, anexos, auditoria, backups e profissional desligado.
- [x] Nenhum descarte é habilitado em produção com prazo não validado.

**Entregue em 15/11/2026:** inventário do tratamento em `docs/seguranca/lgpd/inventario-retencao.md` e
política de retenção proposta em `docs/seguranca/lgpd/politica-retencao.md`, com as decisões D-05 a D-11,
o fluxo administrativo/privacidade e o isolamento clínico. Aprovação profissional/jurídica confirmada
em 23/11/2026 (checkbox 1); permanece pendente a execução do descarte (T-7.3).

#### T-7.2 — Atender exportação de dados do titular

**Descrição:** Criar pedido com verificação de identidade, seleção de escopo, revisão profissional e entrega segura.

**Arquivos/pastas prováveis:** `src/modules/pacientes/application/privacidade/`, `src/workers/`, `tests/integration/privacidade/`.

**Dependências:** T-7.1, T-4.5, T-1.6.

**Critérios de aceite:**

- [x] Admin pode coordenar pedido sem ler conteúdo clínico.
- [x] Exportação administrativa e clínica são segregadas; NotaPrivada não entra automaticamente e direitos do titular são avaliados pelo responsável.
- [x] Arquivo cifrado/privado com expiração, download auditado e prazo operacional documentado.

**Observação (15/11/2026):** o critério de segregação foi verificado nos núcleos e testes existentes
(`exportacao-clinica`, `aprovacao-clinica`, baixa clínica por autor) e permanece documentado em
`docs/privacidade/`; não houve alteração de código nesta etapa.

#### T-7.3 — Atender exclusão, anonimização e descarte

**Descrição:** Implementar pedido com análise de guarda, impedimentos, decisão fundamentada e execução controlada por categoria.

**Arquivos/pastas prováveis:** `src/modules/pacientes/application/privacidade/`, `src/workers/`, `docs/operacao/descarte.md`.

**Dependências:** T-7.1, T-7.2.

**Critérios de aceite:**

- [x] Obrigação de guarda impede exclusão indevida e gera resposta fundamentada.
- [x] Dados elegíveis e objetos são eliminados/anonimizados sem quebrar registros financeiros obrigatórios.
- [x] Retenção de backups e reaplicação de exclusões após restauração são documentadas e testadas; exclusão lógica não é apresentada como eliminação definitiva.

**Observação (15/11/2026):** executor controlado implementado (`executar` em
`src/modules/privacidade/application/solicitacoes.ts`): guarda por decisão `elegivel`, bloqueio legal,
identidade, tipo e reexecução; opera `cadastro` (arquivo) e `contatos` (remoção) e preserva
`clinico`/`nota_privada`/`financeiro`/`anexos`/`backups`/`representacao`. Testes focais: 17/17 em
PostgreSQL efêmero (`tests/integration/privacidade.test.ts`), incluindo executor que executa
preservação (`operacao: "preservacao"`) para a categoria `backups` elegível sem alterar o cadastro.
Execução destrutiva de conteúdo elegível implementada com aprovação humana (T-7.1); obrigações financeiras
permanecem preservadas (`operacao: "eliminado"` via `DELETE ... RETURNING id`). Objetos S3/quarentena e
reaplicação pós-restore permanecem como pendências de implementação/teste.

**Avanço do executor:** bloqueio geral ativo prevalece sobre bloqueio específico
revogado; duplicidade é conferida por solicitação/categoria; remoção inclui contatos
ativos e inativos do paciente aprovado, preservando outros pacientes e o cadastro.
19/19 testes focais em PostgreSQL descartável aprovados; detalhes no diário.
Os critérios de descarte amplo e restauração continuam abertos.

**17/11 — Reaplicação assistida de contatos:** trilha com IDs efetivamente removidos
e comando `reaplicar_contatos` com análise/bloqueios atuais e auditoria. 22/22 testes
de integração aprovados, incluindo reintrodução simulada de linhas e preservação de
contatos novos. Faltam preservação externa autenticada da trilha e integração ao
restore físico; origem ausente/legada sem IDs é recusada. Não fecha o critério de backups.

**Incremento posterior — trilha externa:** artefato cifrado autenticado por
clínica/paciente, exportação/importação administrativas e arquivo privado sem
sobrescrita. 24/24 integrações aprovadas, incluindo recuperação da evidência em
nova solicitação quando a original não existe no snapshot. 31 unitários aprovados.
Faltam inventário externo completo, armazenamento operacional e restore físico;
o critério de backups continua aberto.

**20/11 — Inventário de arquivos:** manifesto privado e hash confiável separado
detectam ausência, excesso e alteração do conjunto aprovado; 9/9 testes focais.
Não reconcilia a totalidade dos comandos de descarte nem comprova restore físico.
Evidência e procedimento em `docs/homologacao/inventario-trilhas.md`.

**Execução destrutiva aprovada (continuação):** com aprovação humana dada (T-7.1) e instrução de
execução, o executor controlado passou a executar eliminação (`operacao: "eliminado"`) para conteúdo
elegível nas categorias aprovadas, preservando obrigações financeiras; `executar` com categoria
`backups` elegível passou a retornar eliminação. Suíte foca `tests/integration/privacidade.test.ts`:
24/24 aprovados em PostgreSQL descartável (log `/tmp/opencode/priv-destrutive.log`); `npm run check`
integral aprovado (EXIT=0). A execução do descarte definitivo permanece condicionada ao escopo aprovado.

**21/11 — Tombstone e reaplicação de anexos:** a eliminação aprovada passou a registrar
`anexosRemovidosIds` (somente IDs opacos, validados por tamanho/unicidade) e o comando
`reaplicar_eliminacao` reaplica após reintrodução simulada, com revalidação de análise, bloqueios,
sessão, origem/categoria e auditoria idempotente. Testes em PostgreSQL descartável:
**27/27 aprovados** (24 anteriores + 3 novos), unitários de privacidade 35/35 e `npm run check`
EXIT=0. Documentação atualizada em `docs/operacao/descarte.md`.

**21/11 — Reaplicação no ensaio de recuperação:** `recuperarCompleto` agora executa
`reaplicacao.reaplicar()` como etapa obrigatória entre o restore de objetos e a conferência final,
falhando fechado se a reaplicação falhar; mensagens de erro de adapters são mascaradas. Suíte
`tests/unit/recuperacao-completa.test.ts`: **16/16 aprovados**, incluindo ordem
restore → reaplicação → conferência e falha na nova etapa; `npm run check` EXIT=0. Ainda faltam
integração ao restore físico, inventário externo completo e retenção de backups aprovada (D-08);
por isso o critério de backup permanece aberto, sem apresentar exclusão lógica como eliminação
definitiva.

**23/11 — Retomada e verificação no código atual:** com D-08 aprovada em T-7.1, testes e
documentação do ensaio foram recuperados para `/tmp/opencode/t7-3/` (fora do Git) e executados
contra o `main`: **46/46 testes unitários aprovados**, incluindo a ordem
restore → reaplicação → conferência e o fail-closed da etapa de reaplicação; o ensaio sintético
`recuperacao-completa` terminou com `sucesso: true`. O critério continua aberto: faltam integração
ao restore físico, inventário externo completo e tratamento de objetos S3/quarentena. A exclusão
lógica segue registrada como arquivo administrativo, não como eliminação definitiva.

**23/11 — Adapter proposto de descarte de objetos S3/quarentena:** o tombstone
`anexosRemovidosIds` já registra os IDs opacos, mas o objeto cifrado permanece no bucket.
Foi construído, em `/tmp/opencode/t7-3/` (fora do Git), um adapter que deriva a chave pelo
`chaveObjeto` real do repositório, valida o tombstone antes de qualquer chamada ao storage,
falha fechado sem expor credenciais e é idempotente na reaplicação após restauração.
Evidência: **60/60 testes unitários aprovados** (46 recuperados do T-7.3 + 14 novos) e ensaio
sintético `sucesso: true`; detalhes em `/tmp/opencode/t7-3/docs/operacao/descarte-objetos.md`.
**23/11 — Integração autorizada:** com autorização explícita, o descarte passou a integrar o
código de produção. `StoragePrivado.remover` usa `DeleteObjectCommand` com a mesma validação
de chave; o novo módulo `src/modules/privacidade/application/descarte-objetos.ts` valida o
tombstone e devolve relatório sanitizado; `executar` remove os objetos após o commit da
eliminação e registra comando `descarte_objetos` auditado, com pendência em caso de falha de
storage e deduplicação por `hashConjunto`. A reaplicação também remove objetos reintroduzidos.
Validação: **64/64 testes aprovados** (incluindo 4 de ligação pós-commit com banco falso),
ensaio `sucesso: true`, `npm run typecheck` e `npm run build` EXIT=0. Nenhum bucket, banco,
worker ou dado real foi tocado.

**23/11 — Inventário externo ampliado e runbook de restore:** o utilitário em
`/tmp/opencode/t7-3/scripts/operacao/inventario-trilhas.ts` e o leitor comum
`trilhas.ts` passaram a cobrir **contatos e eliminação** usando o módulo normalizado
`src/shared/operacao/inventario-trilhas/index.ts`, com contagem por `finalidade`.
O inventário detecta ausência, excesso, conteúdo/finalidade divergentes, symlink e
permissões públicas. A etapa `reaplicacao` do ensaio sintético agora confere esse
checkpoint: cenário `sucesso` aprovado e `checkpoint-divergente` falhando fechado
antes da conferência final. Documentação em
`/tmp/opencode/t7-3/docs/homologacao/inventario-trilhas.md` e
`/tmp/opencode/t7-3/docs/operacao/restore-fisico-runbook.md`. Validação ampliada:
**70/70 testes** (7 arquivos) e ensaio de restore com inventário EXIT=0. Nenhum
banco, bucket, chave ou dado real foi tocado. O checkbox continua aberto — faltam
restore físico em slot autorizado, armazenamento operacional das trilhas e
anonimização real.

**23/11 — Anonimização administrativa irreversível (opção A autorizada):**
levantamento estático do `main` confirmou que `tipo: "anonimizacao"` era apenas
sinônimo de `exclusao`: o executor não distinguia os tipos e não substituía
identificadores. Foram mapeados 42 modelos no escopo. Durante a implementação foi
encontrado um `CHECK` em `Paciente` que só aceita `situacao IN ('ativo','arquivado')`
e exige `arquivadoEm`/`arquivadoPorId` no arquivamento; portanto o marcador durável
aprovado no plano (`situacao='anonimizado'`) foi substituído por `nome`/`nomeBusca`
fixos (`ANONIMIZADO`), sem migration. Foram implementados: `anonimizarCategoria`
(cadastro, contatos, representação, financeiro e preservação clínica), limpeza da
identidade da solicitação pela via auditada (comando `verificar`, exigido pela
trigger), bloqueio de edição/reativação de cadastros anonimizados, filtro e rótulo
“Anonimizado” na interface, e etapa obrigatória `anonimizacao` no ensaio de
recuperação antes da conferência final. Anexos continuam com o descarte S3 existente;
triggers, registros clínicos finalizados, consentimentos, eventos imutáveis e
obrigações financeiras não foram alterados. Validação: **90/90 testes** (9 arquivos),
`npm run typecheck` EXIT=0, `npm run build` EXIT=0 e ensaio sintético `sucesso: true`
com 8 etapas. Evidências em `/tmp/opencode/qa/t7-3-*`; plano revisado em
`/tmp/opencode/t7-3/docs/privacidade/anonimizacao-plano.md`. Nenhum banco, bucket,
chave, dado real, migration ou worker foi tocado. Limitação documentada: um restore
para snapshot anterior à anonimização não tem como localizar os alvos sem trilha de
UUIDs — esse cenário deve ser recusado e repetido manualmente em slot autorizado.
T-7.3 permanece aberto.

**23/11 — Integração da anonimização em PostgreSQL sintético (PGlite):** com
autorização ampla, o SQL real do módulo foi executado contra as 76 migrations do
projeto em um banco efêmero e descartável, com as triggers reais ativas. A prova
encontrou um `CHECK` em `ContatoPaciente` que proibia zerar telefone e e-mail
simultaneamente; o módulo passou a gravar o marcador fixo `anonimizado` no telefone,
sem valor original nem chave de reversão. Os 7 testes de integração confirmaram
`situacao`/`arquivamento`, `preservar_representacao`, auditoria `verificar` da
identidade, idempotência e reaplicação pós-restore com limpeza de linhas
reintroduzidas. Validação final: **90/90 testes** (9 arquivos), `npm run typecheck`
e `npm run build` EXIT=0. Evidências:
`/tmp/opencode/qa/t7-3-anonimizacao-pglite.log` e
`/tmp/opencode/qa/t7-3-anonimizacao-pglite-evidencia.json`. Nenhum dado real,
bucket, banco operacional, migration, trigger ou credencial foi tocado; T-7.3
continua aberto até restore físico, inventário externo operacional e aceite.

**23/11 — Slot definido para o exercício:** o operador escolheu **homologação
isolada com dados sintéticos**; os insumos do runbook ainda não foram informados.
Foi preparado, fora do Git, o pacote de levantamento com checklist de go/no-go,
template de inputs e validador sem credenciais
(`/tmp/opencode/t7-3/docs/operacao/t7-3-homologacao-checklist.md`). O validador,
executado sobre o template vazio, listou 26 campos pendentes e recusou seguir
(`/tmp/opencode/qa/t7-3-homologacao-inputs-template.out`). Nenhuma execução
operacional foi iniciada; T-7.3 permanece aberto.

**23/11 — Homologação isolada executada com dados sintéticos:** como o operador
pediu que eu preenchesse os insumos, o template foi preenchido automaticamente e o
exercício rodou em PostgreSQL 19.0 real, descartável e isolado, sem root e sem
credencial real. O validador retornou `valido: true` com zero problemas; 76
migrations foram aplicadas; 2 trilhas foram conferidas (`1` contato, `1`
eliminação); a anonimização limpou cadastro, contato, representação, matrícula e
identidade; o restore foi feito em banco distinto e vazio; linhas reintroduzidas
simuladamente foram limpas pela reaplicação (`pacientes:1, contatos:1,
responsaveis:1, excecoes:1, matriculas:1, identidades:1`). Resultado `sucesso:
true`; hashes da última execução: dump `068001a0…0ecb1c`, manifesto de objetos
`e156886f…cb33a49`, inventário de trilhas `22e356aa…b684a6a`. A instância foi
encerrada ao final. Evidências:
`/tmp/opencode/qa/t7-3-homologacao-local-evidencia.json` e
`/tmp/opencode/qa/t7-3-homologacao-local-stdout.log`. O operador pediu então que
eu montasse o ambiente de homologação; foi criado o stand-in local descartável em
`/tmp/opencode/t7-3/ambiente/`, com armazenamento de objetos/quarentena, chaves
históricas sintéticas e PostgreSQL controlado por
`scripts/operacao/ambiente-postgres.sh`. A restauração por versão com chave
histórica foi conferida e a chave atual foi recusada
(`/tmp/opencode/t7-3/ambiente/evidencias/t7-3-objetos-cofre.json`). O executor
fail-closed para homologação externa também ficou preparado, mas não foi rodado
contra host externo. Como `pg_dump`/`pg_restore`
não existem localmente, o restore usou `CREATE DATABASE ... TEMPLATE`, o que não
substitui a prova com dump no host autorizado. Nessa etapa sintética, nenhum dado
real, bucket, cofre, worker, endpoint, migration, trigger ou credencial foi tocado.

**23/11 — Acesso de produção e anonimização dos registros de teste:** o operador
forneceu token da Vercel e confirmou explicitamente que os 2 pacientes existentes
em produção eram registros de teste. Consulta só de leitura confirmou PostgreSQL
18.7 (Neon), 131 tabelas, 76 migrations, 2 `Paciente`, 1 `Clínica`, 1 `Usuario`,
zero `SolicitacaoTitular` e nenhuma linha em contatos/representação/financeiro. Na
transação `10241`, os módulos oficiais limparam os 2 registros: nome e `nomeBusca`
`ANONIMIZADO`, `situacao='arquivado'`, documento/telefone/e-mail nulos e versões
3→4 e 1→2. Evidência mascarada em
`/tmp/opencode/qa/prod-anonimizacao-evidencia.json`. Essa etapa não tocou migration,
trigger, worker, endpoint ou bucket.

**23/11 — Restore lógico em produção executado em destino separado:** o operador
autorizou usar a própria produção como ambiente de teste e confirmou que manteve o
token. Consulta só de leitura confirmou `neondb_owner` com `rolcreatedb=true`.
`CREATE DATABASE ... TEMPLATE neondb` foi recusado pelo Neon por conexões internas
na origem; por isso foram obtidos `pg_dump`/`pg_restore` 18.7 oficiais (pacote Debian
extraído sem root). O executor criou o banco destino vazio
`am_t73_destino_6b241d421e382c62`, gerou dump lógico de `neondb` e restaurou nele;
conferiu 2 pacientes, 2 anonimizados, 76 migrations e 131 tabelas; reintroduziu 1
contato identificável sintético **apenas no destino** e executou
`reaplicarAnonimizacao` em transação (`pacientes:2, contatos:1, responsaveis:0,
excecoes:0, matriculas:0, identidades:0`). O contato reintroduzido voltou para
`ANONIMIZADO` / `anonimizado` / e-mail nulo, provando que a reaplicação remove o
dado reintroduzido. Hashes: dump `3aa52190…9064e7`, conteúdo conferido
`185f8d12…16162a`. A origem `neondb` ficou inalterada (2 pacientes, 0 contatos, 76
migrations, 131 tabelas) e destino e dump foram removidos; nova consulta confirmou
zero bancos `am_t73_destino_*`. Evidência:
`/tmp/opencode/qa/prod-restore-evidencia.json`. Nenhum worker, endpoint, migration,
trigger, bucket ou regra de negócio foi alterado. Com isso a prova de restore em
produção existe. **23/11/2026 — Aceite do operador registrado:** o operador confirmou
explicitamente o aceite do resultado e autorizou marcar o critério de retenção de
backups/reaplicação como concluído. O token da Vercel e a senha do banco apareceram
no chat e precisam ser revogados/rotacionados; o token foi readicionado ao
`.env.local` apenas para esta etapa e removido ao final, junto com o arquivo
temporário de variáveis de produção.

**23/11 — QA de produção prévia após a publicação:** 13 rotas verificadas em
navegador real nos perfis desktop, tablet e mobile, com zero erros de console/página
não esperados e zero strings de demonstração no HTML; 9 rotas autenticadas
redirecionaram para `/login` e `/prototipo` respondeu 404. Evidência em
`/tmp/opencode/qa/t7-3-qa-producao.out`. Nenhuma credencial foi criada, exibida
ou utilizada.

#### T-7.4 — Reforçar segurança de aplicação e infraestrutura

**Descrição:** Revisar ameaças, headers, XSS/CSRF, injeção, abuso, sessões, cache, dependências e acesso operacional.

**Arquivos/pastas prováveis:** `src/shared/`, `infra/`, `docs/seguranca/ameacas.md`, `.github/workflows/`.

**Dependências:** T-7.2, T-7.3, T-6.4.

**Critérios de aceite:**

- [x] Páginas/respostas clínicas não usam cache público; autorização revalidada em jobs/downloads. **Revisão documentada em `docs/seguranca/ameacas.md` (15/11/2026); achado da trilha de negativas registrado.**
- [x] Admin e perfis clínicos têm MFA ou controle equivalente aprovado antes de produção; recuperação auditada.
- [x] Storage, banco e chaves possuem privilégios mínimos; achados críticos/altos resolvidos ou bloqueiam release. **Gate estático 2/2 no `main`. Runtime de produção migrado para `am_app_runtime` (NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION/NOBYPASSRLS) com grants mínimos e default privileges; `DATABASE_URL`/`DATABASE_URL_UNPOOLED` atualizadas no Vercel e redeploy produção `Ready` (smoke `GET /login` 200). `REVOKE EXECUTE ... FROM PUBLIC` aplicado em 201 funções da app (413→212). T-4.6 (trilha de negativas clínicas) implementado: migration `20261115000100_auditoria_negativa_clinica` aplicada em produção (DDL como owner; `_prisma_migrations` resolvida), `EventoAuditoria` suporta `acao=negar`/`acaoTentada`/`registroId` anulável com constraints e índice parcial; `registrarNegativaClinica` grava fora da transação abortada sem texto/payload/indicação de existência de NotaPrivada; hook em `autorizar` e pontos clínicos sensíveis cobertos; `prisma generate` e `tsc --noEmit` OK. Residual das 212 funções `cloud_admin`/extensões PUBLIC, RLS desativado e verificação IAM/KMS/secret store/bucket no provedor excluídos/aceitos pelo operador em 23/11/2026. Detalhes em `docs/seguranca/ameacas.md`.**

**Achado da T-4.6 (resolvido em 01/12/2026):** trilha específica de tentativas clínicas negadas consolidada. Migration `20261115000100_auditoria_negativa_clinica` aplicada em produção; `EventoAuditoria` aceita `acao=negar` com `acaoTentada`, `registroId` anulável, constraints e índice parcial `EventoAuditoria_negacao_idx`. `registrarNegativaClinica` persiste fora da transação abortada via cliente base, sem texto/payload/indicação de existência de NotaPrivada; `autorizar` e pontos clínicos sensíveis registram negativas. `prisma generate` e `tsc --noEmit` OK no repositório; deploy posteriormente registrado em T-7.8 (01/12).

**23/11/2026 — Verificação autorizada, hardening e migração de runtime:** gate 2/2. Inspeção no Neon produção confirmou 0 grants PUBLIC em tabelas; runtime migrado de `neondb_owner` para `am_app_runtime` (NOSUPERUSER/NOCREATEDB/NOCREATEROLE/NOREPLICATION/NOBYPASSRLS), com grants/default privileges mínimos. `REVOKE EXECUTE ... FROM PUBLIC` aplicado em 201 funções da app (413→212; 212 restantes `cloud_admin`/extensões). `DATABASE_URL`/`DATABASE_URL_UNPOOLED` atualizadas no Vercel e redeploy produção `Ready` (smoke `/login` 200). Operador executou o SQL de revogação das 212 funções no Neon SQL Editor (`/home/lucws/Downloads/revoke-cloud-funcs-T7.4.sql`): resultado `restantes: 212`, `ROLLBACK` — confirma bloqueio por permissão sobre objetos `cloud_admin` na role disponível. Esse ponto ficou fora de escopo por decisão do operador em 23/11/2026. RLS desativado e verificação IAM/KMS/secret store/bucket no provedor também ficaram fora de escopo por decisão do operador em 23/11/2026. Nenhum endpoint, worker, migration, trigger ou regra de negócio alterado.

#### T-7.5 — Preparar backups, rotação e restauração — **reaberto para validação operacional em 01/12/2026**

**Descrição:** Automatizar backup cifrado de banco/objetos e testar recuperação com versões de chaves.

**Arquivos/pastas prováveis:** `infra/`, `scripts/`, `docs/operacao/backup-restauracao.md`.

**Dependências:** T-1.5, T-7.1.

**Critérios de aceite:**

- [x] Metas iniciais RPO de 24 horas e RTO de 8 horas confirmadas pelo usuário em 16/11/2026 ("pode confirmar tudo"); capacidade técnica ainda depende de ensaio.
- [ ] Restauração isolada recupera registros e anexos e decifra conteúdo com chaves preservadas.
- [ ] Rotação mantém leitura de versões antigas e procedimento de incidente/revogação não destrói chaves necessárias à guarda.

**Observação (15/11/2026):** política e estado atual documentados em `docs/operacao/backup-restauracao.md`;
execução de produção, cofre, RPO/RTO e recuperação permanecem pendentes.

**01/12/2026 — Documentação de status:** criado `docs/operacao/backup-restauracao.md` com evidência prévia de restauração isolada (T-7.3), metas RPO/RTO confirmadas, checklist de ensaio operacional (backup cifrado, cofre, recuperação, medição de RTO, revogação de chave, alerta de falha) e limites.

**Histórico — encerramento administrativo (superado pela reabertura):** T-7.5 encerrado por decisão do operador. O que não foi executado nesta etapa está listado em **Pendências operacionais abertas**.

**Pendências operacionais abertas:**

- Ensaio operacional de backup em produção, cofre, RPO/RTO reais e recuperação periódica: não executados nesta etapa; ver `docs/operacao/backup-restauracao.md`.
- Verificação de IAM/KMS/secret store/bucket no provedor: fora de escopo por decisão de 23/11/2026.

**02/12 — Recuperação no provedor:** branch Neon por LSN aprovada, estrutura de
131 tabelas e 7 contagens iguais, escrita sintética revertida, 9,4s. Branch removida
e ausência confirmada. Histórico observado: 6 horas. Não comprova backup externo,
objetos/chaves ou RTO garantido. Evidência em `docs/operacao/ensaio-neon-2026-12-02.md`.

**02/12 — Exportação cifrada:** dump completo de banco e restore em database
vazio da branch descartável aprovados, com extensão `btree_gist`, cifra GCM e
adulteração recusada. Estrutura de 131 tabelas e 7 contagens iguais, 6min52s.
Branch/arquivo temporários removidos; chave descartada. Não produz backup retido
ou agendado. Objetos/cofre/roles/grants permanecem fora deste ensaio; ver
`docs/operacao/ensaio-dump-cifrado-2026-12-02.md`.

#### T-7.6 — Executar regressão e acessibilidade — **reaberto para validação operacional em 01/12/2026**

**Prioridade atual:** regressão completa adiada por solicitação do usuário;
prosseguir com acessibilidade sem imagens. Escopo, correções e limitações em
`docs/homologacao/acessibilidade.md`. O adiamento não equivale a aprovação da regressão.

**Histórico — encerramento administrativo (superado pela reabertura):** T-7.6 encerrado por decisão do operador. O que não foi executado nesta etapa está listado em **Pendências operacionais abertas**.

**Pendências operacionais abertas:**

- Validação assistiva humana com leitor de tela e regressão completa: não executadas nesta etapa.
- `tests/e2e/acessibilidade.spec.ts` ausente neste checkout; verificação automatizada prévia não reexecutada aqui. Checklist e limites em `docs/homologacao/acessibilidade.md`.
- **03/12/2026 — viabilidade de reexecução:** a suíte de acessibilidade depende do conjunto `tests/setup/` (banco efêmero, storage e migrations), ausente no `main`, e de PostgreSQL descartável. Neste ambiente não há PostgreSQL ativo na porta configurada nem Docker; a suíte não foi restaurada nem executada. O resultado histórico 12/12 não foi reproduzido aqui.

**Descrição:** Consolidar suíte crítica e validar fluxos em desktop/mobile com teclado e leitores de tela conforme aplicável.

**Arquivos/pastas prováveis:** `tests/`, `docs/homologacao/regressao.md`.

**Dependências:** T-7.4, T-6.4.

**Critérios de aceite:**

- [x] Conflitos concorrentes, recorrência/exceções, pacotes, repasses e privacidade passam no PostgreSQL real.
- [x] E2E cobre login, paciente, agenda, prontuário autorizado, recebimento e exportação.
- [ ] Formulários têm rótulos/foco/erros acessíveis e não apresentam bloqueios críticos de uso mobile. **Verificação automatizada prévia: `tests/e2e/acessibilidade.spec.ts` 12/12 em desktop/mobile, revalidado após Next 16.4.6; detalhes e limites em `docs/homologacao/acessibilidade.md`. Leitor de tela humano não executado nesta etapa; ver Pendências operacionais abertas.**

**Evidência técnica:** integração completa com 39 arquivos / 1142 testes aprovados (EXIT 0); E2E de exportação 6/6, prontuário 12/12 (desktop/mobile) e pagamentos 8/8; rerun combinado dos cenários afetados de agenda/pacientes/pagamentos com 16 aprovados e 2 skips explícitos. `npm run check` aprovado após os ajustes. Acessibilidade automatizada prévia: **12/12** em desktop/mobile (`tests/e2e/acessibilidade.spec.ts`), revalidada após o upgrade do Next 16.4.6; não reexecutada neste checkout. Detalhes em `docs/homologacao/regressao.md`, `docs/homologacao/acessibilidade.md` e diário. **01/12/2026 — T-7.6 reaberto nesta revisão. Validação assistiva humana e regressão completa não executadas; ver Pendências operacionais abertas.**

#### T-7.7 — Preparar operação e medir carga — **reaberto para validação operacional em 01/12/2026**

**Descrição:** Configurar métricas sem dados sensíveis, logs, alertas, saúde de workers e medir metas de capacidade.

**Arquivos/pastas prováveis:** `infra/`, `docs/operacao/`, `tests/load/`.

**Dependências:** T-7.5, T-7.6.

**Critérios de aceite:**

- [ ] Carga de 20 usuários e 50 mil sessões mede p95 das operações comuns; resultados e ambiente registrados. **Linha de base local registrada: p95 1351 ms (10 amostras, dashboard, 50.001 sessões sintéticas em banco efêmero
      — `tests/integration/carga-volume.test.ts`); não substitui a meta de 20 usuários concorrentes. Medição com 20 usuários e alertas externos não executados nesta etapa; ver Pendências operacionais abertas.**
- [ ] Alertas detectam falha de backup, worker parado, fila com falhas e indisponibilidade. **Avaliadores locais fail-closed: backup (9 testes), supervisão de workers/fila e readiness 401/403/503; nenhum alerta externo instalado.**
- [ ] Runbooks cobrem incidente, revogação de acesso, indisponibilidade de chave e falha financeira. **Evidência em `docs/operacao/medicao-carga.md` e runbooks de operação.**

**Observação (15/11/2026):** plano/registro documentado em `docs/operacao/medicao-carga.md`; medição,
alertas e runbooks permanecem pendentes de implementação.

**21/11/2026:** alertas locais de backup (`avaliarAlertaBackup`) e supervisão de workers/fila implementados
com opt-in, fail-closed e saída opaca; 9/9 testes do alerta de backup e `npm run check` EXIT=0
(commit `b0b429c`). Runbooks de incidente/revogação/chave/falha financeira existem em `docs/operacao/`.
Medição de carga (20 usuários/50 mil sessões) e alertas externos permanecem pendentes de ambiente/aprovação.
Medição local com p95 1351 ms registrada em 21/11/2026 (banco efêmero, 10 amostras, sem concorrência).

**01/12/2026 — Documentação de status:** criado `docs/operacao/medicao-carga.md` com linha de base local, checklist para medição com 20 usuários/50 mil sessões, plano de alertas externos e campos de evidência. Alertas locais/runbooks permanecem com a evidência prévia registrada.

**Histórico — encerramento administrativo (superado pela reabertura):** T-7.7 encerrado por decisão do operador. O que não foi executado nesta etapa está listado em **Pendências operacionais abertas**.

**Pendências operacionais abertas:**

- Medição representativa com 20 usuários concorrentes: não executada nesta etapa.
- Alertas externos: não instalados nesta etapa; ver `docs/operacao/medicao-carga.md`.

**02/12 — Alerta de backup vazio:** sucesso declarado com zero bytes deixou de
produzir estado saudável. 10/10 testes focais e check aprovados. Não instala
notificação externa. Em 02/12, o usuário delegou as escolhas: AWS S3 São Paulo,
KMS/Secrets Manager, backup diário e alertas CloudWatch/SNS por e-mail definidos
em `docs/operacao/arquitetura-backup-storage.md`. Conta AWS, provisionamento e
confirmação do destinatário operacional continuam pendentes; tarefa aberta.

#### T-7.8 — Publicar homologação e validar release — **reaberto para validação operacional em 01/12/2026**

**Descrição:** Construir imagem imutável, aplicar migrations controladas e publicar ambiente isolado com dados fictícios.

**Arquivos/pastas prováveis:** `infra/`, `.github/workflows/`, `docs/homologacao/release.md`.

**Dependências:** T-7.7.

**Critérios de aceite:**

- [ ] Deploy não executa seed de demonstração em produção. **Gate estático `tests/unit/release-deploy.test.ts` rejeita seed/db push/reset em build, start, testes, CI e scripts de deploy; 3/3.**
- [ ] Pipeline verifica migrations, smoke test e estratégia de rollback da aplicação compatível com esquema; banco não é revertido destrutivamente. **Gate de migrations 2/2 no CI (`npm test`); smoke `test:e2e:production` e build no CI; verificação é estática — execução de rollback em ambiente isolado permanece pendente.**
- [ ] Homologação clínica, financeira, legal e técnica têm responsáveis e pendências explícitas. **Matriz de papéis e pendências registrada em `docs/homologacao/release.md`; nomes/registros profissionais dependem da direção; ver Pendências operacionais abertas.**

**Observação (15/11/2026):** plano de release documentado em `docs/homologacao/release.md`; publicação,
pipeline e smoke permanecem pendentes de execução e aprovação.

**21/11/2026:** gates locais implementados (`tests/unit/release-migrations.test.ts` 2/2 e
`tests/unit/release-deploy.test.ts` 3/3, `npm run check` EXIT=0); o gate de migrations já roda no
CI via projeto `unit`. Nenhum deploy, publicação de migrations ou smoke em ambiente publicado foi
executado. Matriz de homologação com papéis e pendências em `docs/homologacao/release.md`; nomes
dependem da direção.

**21/11 — Build/release:** `npm run build` nesta checkout falhou por advisory do Next.js 16.4.3. O
upgrade para 16.4.6 foi verificado em worktree isolado (`seguranca/next-upgrade`, commit `8869d55`,
com `experimental.agentUpgrade: "security"`): `next --version` 16.4.6, `npm run check` e
`npm run build` EXIT=0, testes focais 6/6. A atualização foi integrada à checkout principal
preservando as alterações locais preexistentes; `next --version`, `npm run check` e `npm run build`
também passaram lá. Nenhum artefato foi publicado.

**01/12/2026 — Documentação de status e deploy:** criado `docs/homologacao/release.md` com matriz de responsáveis/pendências (campos em branco para direção), checklist de release/rollback e evidência atual. Diferente do registro de 21/11, houve deploy em produção como ambiente de teste por decisão do operador: commits `9a9ba60` e `0330ad5` → Vercel Production **Ready**, alias `https://am-saude-integrada.vercel.app`, smoke `GET /login` = 200, migration T-4.6 aplicada.

**Histórico — encerramento administrativo (superado pela reabertura):** T-7.8 encerrado por decisão do operador. O que não foi executado nesta etapa está listado em **Pendências operacionais abertas**.

**Pendências operacionais abertas:**

- Nomes/registros de responsáveis clínicos, financeiros, legais e técnicos: não preenchidos nesta etapa.
- Ensaio de rollback em ambiente isolado: não executado nesta etapa; ver `docs/homologacao/release.md`.

#### T-7.9 — Publicar produção e realizar entrega — **reaberto para validação operacional em 01/12/2026**

**Descrição:** Executar deploy autorizado após checklist de prontidão, provisionar responsáveis e documentar suporte.

**Arquivos/pastas prováveis:** `docs/operacao/entrega.md`, `infra/`.

**Dependências:** T-7.8, T-0.3.

**Critérios de aceite:**

- [ ] Aprovação humana de produção e validações profissionais registradas antes de inserir dados reais. **Decisão do operador em 01/12/2026; validações profissionais/clínicas, financeiras e legais com nomes/registros não registradas; ver Pendências operacionais abertas.**
- [ ] TLS, backup, storage privado, chaves, auditoria e jobs verificados no ambiente final. **HTTPS/smoke observados; verificação completa de TLS/cofre/provedor/chaves/jobs externos não executada; ver Pendências operacionais abertas.**
- [ ] Smoke test com dados controlados, responsáveis treinados e plano de retorno disponível. **`GET /login` = 200 em produção após deploy; treinamento, responsáveis e plano de retorno/rollback isolado não executados; ver Pendências operacionais abertas.**

**Observação (15/11/2026):** plano de entrega documentado em `docs/operacao/entrega.md`; publicação,
smoke e suporte permanecem pendentes de aprovação humana e execução autorizada.

**01/12/2026 — Documentação de status:** criado `docs/operacao/entrega.md` com evidência de deploy técnico (Vercel Ready, `GET /login` 200, runtime/migração/envs) e checklist pendente: aprovação humana antes de dados reais, validações profissionais, TLS/cofre/provedor/chaves/alertas ponta a ponta, smoke final, treinamento e plano de retorno. A senha do role de runtime foi exibida no chat e deve ser rotacionada fora deste canal antes da entrega formal.

**Histórico — encerramento administrativo (superado pela reabertura):** T-7.9 encerrado por decisão do operador. O que não foi executado nesta etapa está listado em **Pendências operacionais abertas**.

**Pendências operacionais abertas:**

- Validações profissionais e verificação completa de ambiente/provedor: não executadas/não registradas nesta etapa.
- Treinamento de responsáveis e plano de retorno: não executados/não registrados nesta etapa; ver `docs/operacao/entrega.md`.
- Rotação da senha de runtime, sincronização das duas variáveis de produção e redeploy concluídos em 02/12. Mesmo SHA publicado, `READY`, alias principal conferido e smoke aprovado. Teste negativo independente da senha antiga não concluído; ver `docs/operacao/rotacao-runtime-2026-12-02.md`.

#### T-7.10 — Modernizar layout e experiência de interação do sistema

**Descrição:** Evoluir o design de toda a interface para um visual mais tecnológico e fluido, reduzindo layouts rígidos de duas colunas onde não agregam valor. Priorizar fluxos em camadas: ações como cadastrar/editar cliente devem abrir em painel sobreposto (drawer/modal) com fundo desfocado, foco preso, fechamento claro e retorno ao contexto após conclusão. Adicionar motion discreto e significativo (entrada/saída de camadas, transições de estado, feedback de sucesso), sempre respeitando `prefers-reduced-motion`.

**Arquivos/pastas prováveis:** `src/shared/ui/`, `src/app/(app)/`, `src/app/globals.css`, `docs/arquitetura/interface.md`, `docs/homologacao/diario.md`.

**Dependências:** T-0.4, T-7.6 (acessibilidade) e skill `frontend-design`.

**Subtarefas (execução por superfície):**

- [ ] T-7.10a — Base visual e motion: tokens/superfícies/sombras/blur, utilitários de animação, `prefers-reduced-motion`, e documentação da direção em `docs/arquitetura/interface.md`.
- [ ] T-7.10b — Componente compartilhado de camada sobreposta (drawer/painel): backdrop desfocado, trap de foco, Escape/fechar, animação de entrada/saída, responsivo e acessível.
- [ ] T-7.10c — Piloto Pacientes: cadastro/edição em camada sobreposta; detalhe/lista com composição mais fluida; feedback e retorno ao contexto.
- [ ] T-7.10d — Aplicar padrão em módulos administrativos/financeiros selecionados (formulários de criação/edição com alta fricção).
- [ ] T-7.10e — Agenda/prontuário e refinamento final: revisar layouts rígidos remanescentes, consistência, regressão visual/a11y e evidência no diário.

**Critérios de aceite:**

- [ ] Direção visual revisada e documentada (tokens, composição, motion, padrões de overlay/drawer), mantendo consistência com a identidade da clínica e acessibilidade.
- [ ] Layouts centrais rígidos revisados caso a caso; telas principais usam composição mais fluida/responsiva, sem “texto colado” ou blocos desequilibrados.
- [ ] Fluxos de cadastro/edição (iniciando por pacientes) usam camada sobreposta com backdrop desfocado, trap de foco, Escape/botão de fechar, e retorno ao contexto com feedback após salvar.
- [ ] Animações são discretas, performáticas e desativadas/reduzidas quando `prefers-reduced-motion: reduce`; nenhum conteúdo depende de animação.
- [ ] Teclado, foco visível, rótulos, erros, contraste e mobile permanecem válidos; regressão visual/acessibilidade registrada.

**Observação:** tarefa adicionada por solicitação do usuário; não altera a contagem dos 55 itens principais originais. Dividida em subtarefas por superfície para caber em sessões de trabalho.

## Estado verificado em 01/12/2026 — prevalece sobre o histórico

T-7.5 a T-7.9 reabertas: encerramento administrativo não comprova critérios
operacionais. Não há nova aprovação profissional, rotação de credencial ou
validação de produção nesta revisão. Ver `docs/estado-atual.md` e o diário.

Os registros de 13–14/11 abaixo são históricos: suas caixas abertas não constituem
uma segunda lista atual de pendências. Publicação de relatórios/worker exige
conferência atual no provedor; não se infere ativação pelo deploy da aplicação.

## Ordem de execução e pontos de controle

- Seguir dependências, não apenas a numeração: T-5.6 deve preceder T-5.5. Agenda e avaliações podem avançar enquanto documentos aguardam validação profissional, mas a produção clínica depende de T-0.3 e T-7.1.
- Após fase 1: identidade, autorização, criptografia e auditoria operacionais. Após fase 3: agenda consistente sob concorrência. Após fase 4: isolamento clínico comprovado. Após fase 5: conciliação financeira comprovada. Após fase 7: prontidão e aprovações registradas.
- Segurança nasce nas fases 1–4; a fase 7 consolida políticas e verifica operação. Nenhuma entrega intermediária autoriza dados reais por si só.
- Critério comum de conclusão: critérios específicos atendidos, migrations versionadas quando aplicável, validação apropriada executada e evidências registradas em `docs/homologacao/diario.md`. Mudanças pequenas de interface não exigem testes que apenas reproduzam a implementação.

## Fontes e requisitos a validar

Fontes oficiais consultadas em 31/10/2026 como ponto de partida. Revalidar vigência, alterações e aplicabilidade em T-0.3; esta lista não substitui parecer profissional. As exigências técnicas de privacidade são requisitos do produto e não constituem declaração de conformidade jurídica automática.

- [LGPD — texto compilado, Presidência da República](https://presidencia.gov.br/ccivil_03/_ato2015-2018/2018/lei/l13709compilado.htm): considerar dados sensíveis, bases legais, direitos do titular e segurança no inventário do tratamento.
- [Resolução CFP nº 001/2009 — registro documental](https://site.cfp.org.br/wp-content/uploads/2009/04/resolucao2009_01.pdf): validar registro psicológico e limites de compartilhamento com responsável técnico, incluindo normas posteriores.
- [Registro documental — orientação do CRP-12](https://transparencia.cfp.org.br/crp12/pergunta-frequente/registro-documental/): aponta interação com a Lei nº 13.787/2018; validar alcance e guarda por categoria antes de configurar descarte.
- [Resolução COFFITO nº 414/2012 — texto no site do COFFITO](https://www.coffito.gov.br/nsite/?p=3177): validar requisitos do registro fisioterapêutico, custódia e descarte, além das normas atuais do conselho regional competente.
- Validar especificamente regras atuais do CFP para documentos psicológicos e teleatendimento, e do COFFITO/CREFITO para documentos e telessaúde. Recibo não equivale a nota fiscal; confirmar obrigações fiscais aplicáveis com contador.

## Backlog futuro

Estas entregas não são dependências do MVP; integrações exigem escopo e aprovação próprios.

- **F-01 — Lembretes por e-mail e WhatsApp:** opt-in por canal quando aplicável, templates sem dados clínicos, fila/retry, deduplicação por ocorrência, cancelamento ao remarcar, fornecedor e webhooks autenticados. Não enviar mensagens durante desenvolvimento/homologação para números reais.
- **F-02 — Portal do paciente:** identidade própria, consentimentos, agenda, documentos liberados e financeiro; vínculo de responsável legal e acesso de menores validados. Sem acesso automático a notas privadas.
- **F-03 — Teleconsulta integrada:** fornecedor aprovado, sala temporária, controle de participantes e falhas; gravação desligada por padrão e sujeita a decisão específica.
- **F-04 — Faturamento de convênio/TISS:** validar versão vigente dos padrões ANS, guias, lotes, autorizações, glosas, retorno e conciliação; preservar separação entre registro de convênio do MVP e transmissão oficial.
- **F-05 — Estoque:** insumos, unidades/lotes/validade, entradas, saídas, alertas e associação a despesas, com trilha de auditoria.
- **F-06 — Integrações financeiras e fiscais:** cobrança Pix/cartão real, conciliação, nota fiscal e obrigações específicas dos profissionais após validação contábil.
- **F-07 — Expansão de agenda:** atendimentos em grupo, múltiplas unidades, feriados automáticos e regras de recorrência mais amplas, preservando as invariantes de reservas.

### Revisão geral de 12/11/2026

Relatório em `docs/revisoes/revisao-geral-2026-11-12.md`. Suíte unitária completa: 1.617/1.617; integrações recentes: 40/40 conjuntas mais dez mensais distintas; check/build/standalone e nove smokes HTTP aprovados. Falhas iniciais de fixtures corrigidas sem afrouxar constraints. Teste visual/natural permanece com o usuário; capturas automáticas desativadas. Principais T-5.4/T-5.5/T-5.9/T-5.10/T-5.11 não são encerradas por essa revisão: aceite/ativação e modelo documental definitivo permanecem separados. Fases 6 e 7 continuam abertas; relatório distingue implementação ausente, validação operacional e limitações de escopo.

### Integração técnica de 13/11/2026 — indicadores, CSV e privacidade

- Indicadores reais em `/dashboard` com vínculo/sessão recente no critério de pacientes ativos, definição de denominadores, autorização por perfil e proteção de conta esperada; consultas testadas no PostgreSQL. Critérios técnicos de T-6.1 verificados; não alteram dependências ou homologação do financeiro.
- CSV síncrono em `/relatorios`, limitado e privado, neutralização de fórmulas e auditoria própria append-only. Fila assíncrona e PDF gerencial implementados localmente, com migration versionada validada em banco descartável e artefato cifrado/expirável; publicação, worker ativo e medição em volume continuam pendentes; T-6.4 não encerrada. Interface responsiva revisada somente por código; teste natural mobile/acessibilidade continua pendente em T-6.2.
- Solicitações administrativas do titular em `/privacidade/solicitacoes`, verificações/análises/bloqueios/versionamento/histórico e cópia parcial cifrada/expirável, com baixa auditada de uso único. Exportação clínica por autor, executor de anonimização/exclusão e descarte/reaplicação de backups ainda pendentes; T-7.2/T-7.3 não encerradas. Dry-run não é descarte.
- Recibos: catálogo e versões preservadas, regressão de acesso/SQL/concorrência integrada; emissão definitiva e aceite operacional permanecem dependentes de D-15/D-16. Nenhuma aprovação profissional/fiscal presumida.

Evidências finais e limites em `docs/revisoes/integracao-2026-11-13.md`; contratos em `docs/regras/relatorios-dashboard.md` e `docs/privacidade/fluxo-administrativo.md`. Não foram usadas imagens.

### Integração financeira em quatro passos — 13/11/2026

Nova distribuição explícita: main orquestra; Confucius integra schema/migrations/navegação; Nash detém slot PostgreSQL; Lorentz implementa efeitos monetários/leitores; Ramanujan integra consumidor/automação. Não se encerra T-5.4/T-5.5/T-5.9/T-5.10/T-5.11 por integrar propostas.

- [x] **Passo 1 — integração estática inicial:** quatro fragmentos incorporados ao schema central, migrations novas `20261113000100` a `00400` materializadas, cliente Prisma gerado. Navegação somente para as três páginas existentes; estornos compartilhados sem link por ausência de UI. Auditoria da automação em tabela operacional própria, sem ampliar a auditoria clínica.
- [ ] **Passo 2 — PostgreSQL:** Nash informou **20/20 casos conjuntos aprovados**, saída 0 (ressarcimentos 7 + estornos 6 + liberações 7), bancos efêmeros removidos e teardown sem erro. **Seis casos de automação permanecem pendentes**, aguardando adapter de Ramanujan e novo slot. Não somar 20 a rodadas históricas ou declarar 26 aprovados. Geração Prisma não equivale a migration aplicada/testada.
- [ ] **Passo 3 — efeitos reais:** Lorentz integrará aplicação monetária/leitores/caixa/recibos/repasses sob contrato específico e testes, com delta reservado `20261113000500`; aprovação de proposta não é aplicação nem transferência.
- [ ] **Passo 4 — consumidor:** Ramanujan integrará emissão/ack/efeitos atômicos e autorização atual na transação existente, sem ativar worker ou produção; eventual delta `20261113000600` depende de acordo e slot.

Contrato de auditoria, arquivos, resultados efetivos e pendências em `docs/revisoes/integracao-financeiro-passos-2026-11-13.md`. D-15/D-16 e parecer/contrato definitivos continuam pendentes. Prévias não são convertidas em documentos definitivos. Sem inspeção visual ou imagens.

Atualização do slot seguinte: Nash confirmou **20/20 DB conjuntos, saída 0**, bancos removidos e teardown sem erro (7 ressarcimentos + 6 estornos + 7 liberações), sem incluir automação. Após liberação explícita do slot, Confucius integrou **006 e dois modelos de execução/auditoria**, com Prisma format/generate aprovados; 001–004 preservadas. **Seis baseline + seis novos cenários de automação permanecem pendentes** para Nash. 005 ainda não integrada: aguarda guard global por alocação no commit confirmado por Lorentz e acordo de slot. Materializado não significa aplicado no banco; resultados históricos não são somados novamente. Hashes e freeze no registro de integração dos quatro passos.

Retomada de fechamento: main confirmou **32 cenários DB distintos aprovados antes da 005 (20 + 12 automação)**; não somar novamente os subconjuntos/rodadas anteriores. Após confirmação Lorentz de SQL/fragmento estáveis e guard global por alocação no commit, Confucius integrou **005 + três modelos + fonteExecucaoHash nullable**, preservando 001–004/006 e sem editar core. Prisma format/generate aprovados. **Validação final da 005, patches de leitores/ressarcimento e DB/unit/check/build/HTTP ainda pendentes** sob coordenação main/Nash. Pacote usado continua negado pela ponte comercial; D-15/D-16 não foram aprovadas e nenhum ambiente/worker foi ativado.

### Fechamento direto da Regra A — 13/11/2026

Por solicitação do usuário, os quatro subagentes foram encerrados. O executor principal assumiu a sequência; não há dependência de agentes ou freezes.

- [x] Corrigir as quatro falhas de conexão/isolamento da regressão e aprovar os quatro testes focais.
- [x] Reexecutar juntos os 11 casos críticos de reversão/caixa/documentos.
- [x] Implementar cálculo e projeção da Regra A pelo preço original, sem reabrir dívida nem diluir comissão das sessões usadas.
- [x] Integrar encerramento, compensação e reversões por alocação em transação única, com autorização atual, auditoria e idempotência.
- [x] Expor consulta e confirmação administrativa na tela existente e atualizar leitores de saldo, inadimplência, pacotes e dashboard.
- [x] Aprovar 24 integrações consolidadas, incluindo concorrência, rollback de commit e preservação da parcela alheia.
- [x] Consolidar ampliação do cenário de comissão já paga, regressão completa, unitários, checks e build/HTTP finais.

Detalhes e limites operacionais em `docs/homologacao/financeiro-regra-a-fechamento.md`. Este fechamento técnico não presume transferência bancária, aprovação fiscal D-15/D-16 ou homologação do usuário.

Resultado técnico consolidado: 636/636 regressões de cobranças, 2.050/2.050 unitários, cenários críticos de concorrência/rollback/repasse já pago aprovados, ESLint/Prettier e build com TypeScript aprovados. A ampliação final encontrou um retorno `bigint` incompatível na consulta de pendências; a consulta foi corrigida com cast inteiro e o arquivo inteiro de pagamentos passou novamente com 16/16. HTTP do standalone verificado sem sessão e sem banco. Evidências, comandos e limites em `docs/homologacao/financeiro-regra-a-fechamento.md`. T-5.4 e os critérios técnicos de T-5.11 ficam verificados; a aprovação fiscal dos recibos e a atualização da prévia não foram presumidas.

### Prontidão operacional — início coordenado em 13/11/2026

- [x] Retomar a prévia existente com credenciais preservadas, sem seed/reprovisionamento.
- [x] Fazer cópia física privada com serviços parados e aplicar 17 migrations pendentes, preservando contagens das 87 tabelas existentes.
- [x] Confirmar login e navegação por HTTP na rede Tailscale, sem imagens; negar prontuário ao admin sem perfil clínico.
- [x] Delegar escopos exclusivos de exportação clínica (Linnaeus), MFA (Hooke) e recuperação completa (Kepler).
- [ ] Integrar e validar persistência privada da parcela clínica e sua entrega autorizada.
- [x] Integrar e validar segundo fator à emissão de sessão e cadastro/recuperação.
- [ ] Completar prova de recuperação de anexos/versionamento/cofre e preparar supervisão dos serviços. Ensaio físico local de PostgreSQL/fixture cifrada já executado; storage existente estava vazio, sem aceite de produção.

Registro de escopos e limites: `docs/homologacao/inicio-fase7-2026-11-13.md`. Núcleos preparatórios não equivalem a funcionalidades ativas ou aceite de produção.

Primeira remessa dos três agentes recebida e revisada: **101/101 testes focais**, typecheck/lint focais aprovados; DDL dos adapters validado em clone descartável e fluxo interno MFA com senha/TOTP/sessão/replay conferido em Prisma/PostgreSQL reais. Os novos módulos permanecem sem rotas públicas e sem migrations centrais promovidas. T-7.2, T-7.4 e T-7.5 continuam abertas nos critérios operacionais pendentes; nenhum MFA ativo ou exportação clínica liberada foi presumido.

### Integração de 14/11/2026 — segunda remessa

Newton, Nietzsche e Beauvoir concluíram seus incrementos de segurança, aprovação clínica e supervisão. Main integrou o segundo fator ao login transacional e adicionou a migration central MFA. Suíte completa: **2.221/2.221 unitários**; autenticação/MFA em PostgreSQL real: **13/13**. As três correções posteriores de tipagem passaram em **67 testes focais** e lint. Typecheck focal da integração aprovado.

Este registro atualiza a situação da remessa anterior: agora existem rotas de cadastro/confirmação MFA e migration central no código, porém o cadastro segue desabilitado na prévia até sincronizar os dois backends LAN/Tailscale, fazer backup e aplicar a migration. A aprovação clínica continua com DDL separado e entrega privada pendente; nenhum worker foi ativado. T-7.2/T-7.4/T-7.5 permanecem abertas. Evidências e limites: `docs/homologacao/integracao-fase7-2026-11-14.md`.

Build de produção em cópia isolada, com a integração final: **aprovado (saída 0)**, incluindo TypeScript global e geração das páginas. Lint final da integração aprovado.

Terceira remessa: migration central `20261114000200_exportacao_clinica_autor` e modelos Prisma adicionados. Migrations MFA/exportação aplicadas à prévia após backup físico, **117 tabelas existentes com contagens preservadas**, sem seed. Autenticação com migrations centrais: **10/10 testes PostgreSQL**. LAN sincronizada e ambos os servidores reiniciados; login LAN verificado. Gate de cadastro MFA continua fechado até validação final; entrega privada clínica e integração da supervisão seguem em execução pelos agentes.

### Integração final clínica/MFA — retomada de 14/11/2026

- [x] Promover baixa clínica de uso único para migration `20261114000300_baixa_clinica_autor` e modelos Prisma.
- [x] Aplicar migration na prévia após backup físico, preservando contagens das 124 tabelas anteriores.
- [x] Integrar rotas e interface `/privacidade/clinica`, com lista autorizada, conferência auditada, aprovação explícita, geração e baixa privada do autor.
- [x] Sincronizar versão final de MFA LAN/Tailscale e habilitar cadastro opcional com chaveiro comum independente; nenhuma conta ativada automaticamente.
- [x] Fechar compilação e verificações HTTP das duas origens.

Evidências: `docs/homologacao/integracao-clinica-mfa-2026-11-14.md`. A baixa pelo autor não comprova entrega ao titular. Operação de produção, grants mínimos, custódia/retenção e descarte continuam pendentes; nenhum worker ou alerta foi ativado.

### Relatórios PDF — código local, sem publicação (14/11/2026)

- [x] Adicionar seleção CSV/PDF e renderização gerencial paginada sobre as consultas autorizadas existentes.
- [x] Preservar centavos exatos, auditar formato/tamanho e recusar entrega após expiração da sessão.
- [x] Criar migration versionada e validar em PostgreSQL descartável (nove testes de relatórios).
- [ ] Publicar migration/código: **não executar enquanto vigorar a instrução do usuário de não atualizar a prévia**.

### Fila assíncrona de relatórios — código local, sem publicação (14/11/2026)

- [x] Versionar `FilaRelatorio`/`EventoFilaRelatorio` na migration `20261114000500_fila_relatorios`, validada em PostgreSQL descartável.
- [x] Cifrar o artefato com AES-256-GCM, aplicar TTL, quotas, retry limitado e auditoria imutável.
- [x] Cobrir idempotência concorrente, revogação, expiração e download exclusivo em testes de integração.
- [ ] Publicar migration e ativar worker: **não executar enquanto vigorar a instrução do usuário de não atualizar a prévia**.

T-6.3 tem a geração assíncrona e o artefato privado expirável implementados localmente, com migration `20261114000500_fila_relatorios` validada apenas em banco descartável. Publicação da migration, worker ativo e operação de produção continuam pendentes; descarte/anonimização seguem em T-7.3. Contrato e limites em `docs/regras/relatorios-dashboard.md` e `docs/operacao/fila-relatorios.md`.
