# Plano de refatoração visual — AM Saúde Integrada

## Visão geral

Refatorar a interface do sistema para seguir a composição visual da [referência GestãODS — prontuário](https://www.gestaods.com.br/wp-content/uploads/2024/03/gestaods-sistema-medico-PRONTUARIO-1-1.png), adaptada à clínica de psicologia e fisioterapia. O objetivo é tornar o **paciente o centro da navegação**: identificação e ações no topo, seções em abas, resumo clínico autorizado, próximos atendimentos e indicadores relevantes. A aplicação inteira deve compartilhar a mesma linguagem visual.

Este plano complementa `task.md`; não altera as regras de negócio nem declara concluída qualquer tarefa daquele arquivo. Cada tarefa abaixo cabe em uma sessão do Codex. Marcar uma caixa somente após conferir o critério correspondente. Executar as tarefas em ordem de dependência, sem iniciar a tarefa seguinte para compensar uma pendência da anterior.

## Suposições e limites

- A imagem serve como **referência de composição**, não como licença para reutilizar logotipo, ilustração, ícones, textos, dados de pacientes ou código da GestãODS.
- Manter o nome e a identidade da AM Saúde Integrada. A direção visual proposta usa roxo na barra superior, fundo claro, navegação lateral compacta, abas discretas e ações em cores semânticas. Ajustar tonalidades após conferir contraste.
- Os dados da imagem são exemplos fictícios. Não criar módulos de vacinas, cirurgias, marketing ou orçamentos apenas para reproduzir a captura; usar Pacientes, Agenda, Prontuário, Financeiro, Arquivos e Relatórios conforme autorização existente.
- Etiquetas clínicas, dados financeiros e notas psicológicas obedecem às permissões atuais. **Notas privadas aparecem apenas para o psicólogo autor**, inclusive em cartões de resumo, busca, histórico, notificações e estados de carregamento. Não inferir nem exibir diagnósticos a partir da referência.
- Este é um projeto de interface. Mudanças em endpoints ou modelo de dados exigem tarefa própria com revisão de segurança; não ampliar acesso para viabilizar um layout.
- Respeitar a preferência atual de conferência sem capturas de tela automáticas: revisar código, DOM, CSS, estados de interface e testes automatizados; a avaliação visual final pode ser feita pela pessoa usuária na prévia.
- Não incluir dados reais de pacientes em fixtures, logs, documentação ou prévia pública.

## Stack e pontos de entrada existentes

- Next.js App Router 16, React 19, TypeScript, CSS global e CSS por módulo, tokens CSS, componentes em `src/shared/ui/`.
- Estrutura comum: `src/shared/ui/app-shell/AppShell.tsx`, `AppShell.css`, `src/shared/ui/tokens.css`, `src/shared/ui/componentes.tsx` e `componentes.css`.
- Telas principais: `src/app/(app)/pacientes/`, `prontuario/`, `agenda/`, `dashboard/`, `financeiro/`, `equipe/`, `relatorios/`, `privacidade/`, `seguranca/` e as rotas públicas de autenticação.
- Escopo de cobertura: todas as páginas de uso real em `src/app/(app)/`, a página inicial `/`, login, recuperação e definição de senha. A rota `/prototipo` é uma demonstração separada e já fica indisponível em produção; não integra a interface real.
- A tela de pacientes hoje combina listagem e detalhe no componente `pacientes.tsx`; o prontuário tem painel próprio em `prontuario/painel.tsx`. A refatoração deve decidir a navegação entre ambos antes de trocar a apresentação.
- Arquivos locais não relacionados já podem estar modificados; cada commit deve incluir apenas os arquivos da tarefa.

## Direção visual

| Elemento       | Referência adaptada                      | Regra para a AM Saúde Integrada                                                                                      |
| -------------- | ---------------------------------------- | -------------------------------------------------------------------------------------------------------------------- |
| Barra superior | Faixa roxa contínua com ações à direita  | Marca à esquerda, busca e ações realmente disponíveis; nada de contadores fictícios                                  |
| Navegação      | Trilho vertical claro com ícones         | Ícone + nome acessível, item ativo evidente; no mobile, menu com foco controlado                                     |
| Paciente       | Nome e marcadores no topo                | Nome social quando existente, identificação e apenas alertas autorizados; evitar exposição clínica em páginas gerais |
| Conteúdo       | Superfície branca ampla e bordas sutis   | Abas de Atendimento, Prontuário, Arquivos e Financeiro conforme perfil; conteúdo sem cartões decorativos repetidos   |
| Resumo         | Dados e próximos atendimentos em colunas | Resumo cadastral e próximos horários, com estados vazios e ações úteis                                               |
| Indicadores    | Linha de métricas na base do resumo      | Sessões realizadas, faltas, próximas sessões e demais métricas que já têm origem confiável                           |

### Tokens iniciais a confirmar na primeira tarefa

- Roxo principal `#7A35A8`; roxo escuro `#59237F`; roxo suave `#F1EAF7`.
- Fundo `#F6F7F9`; superfície `#FFFFFF`; texto `#222A35`; borda `#DDE2E8`.
- Laranja apenas para edição ou atenção, se o contraste e o significado forem consistentes; azul para informação; vermelho para erro. Cores nunca são o único sinal de estado.
- Manter a fonte já carregada no projeto até avaliar legibilidade; títulos de seção em peso 600–700, texto base mínimo de 14 px, alvos de toque de pelo menos 44 × 44 px.
- Desktop: barra superior de cerca de 64–72 px, trilho lateral de cerca de 64–80 px, conteúdo central fluido com largura máxima coerente. Mobile: barra compacta e navegação acionável, sem largura fixa que provoque rolagem horizontal.

### Composição alvo do espaço do paciente

```text
┌──────────────────── barra superior roxa ─────────────────────┐
│ marca   navegação/busca                         conta/ações │
├── trilho ─┬──────────────── conteúdo ────────────────────────┤
│ ícones   │ Nome do paciente     alertas permitidos   ações   │
│          │ [Resumo] [Atendimentos] [Prontuário] [Arquivos]   │
│          │ Dados de contato     Próximas sessões             │
│          │ Indicadores relevantes e histórico                │
└──────────┴────────────────────────────────────────────────────┘
```

## Convenções de execução

- Uma tarefa por sessão e um commit por tarefa ou por pequeno conjunto que compartilhe o mesmo componente. Não misturar refatoração visual com alterações em regras clínicas ou financeiras.
- Preservar rotas, consultas, filtros, ações e estados existentes. Quando a disposição mudar, manter links e rótulos claros para não esconder funções.
- Texto da interface em português do Brasil. Usar os componentes e ícones existentes; acrescentar variações reutilizáveis em `src/shared/ui/` em vez de duplicar CSS.
- Verificar desktop (1440 px), tablet (768 px) e mobile (375 px) por estrutura/estilos, navegação por teclado, foco visível, contraste WCAG AA e `prefers-reduced-motion`.
- Para tarefas que alterem comportamento, executar testes focais; para tarefas puramente visuais, lint, typecheck, build e checagens de DOM/CSS são suficientes. A validação manual por perfil fica no fechamento.

## Fase 0 — Definição e inventário

### D-0.1 — Registrar especificação visual e inventário

**Descrição:** comparar a imagem com as telas atuais, listar componentes reaproveitáveis, dependências CSS e rotas que mostram dados de pacientes. Registrar tokens finais, medidas, hierarquia, estados responsivos e decisões de acessibilidade em um documento curto.

**Arquivos prováveis:** `docs/design/referencia-gestaods.md` (novo), `src/shared/ui/tokens.css`, `src/shared/ui/app-shell/`, `src/app/(app)/pacientes/`, `src/app/(app)/prontuario/`.

**Critérios de aceite:**

- [x] Documento separa elementos da referência que serão adaptados e elementos incompatíveis com o produto.
- [x] Paleta final tem valores, finalidade e combinações de texto/fundo com contraste verificado.
- [x] Inventário relaciona cada área visual às rotas e componentes atuais.
- [x] Mapa de dados identifica quais resumos e indicadores já existem; lacunas não são preenchidas com números fictícios.

**Dependências:** nenhuma.

### D-0.2 — Definir navegação e permissões do espaço do paciente

**Descrição:** desenhar o fluxo lista → paciente → aba, com rótulos e visibilidade por perfil. Decidir se o detalhe terá rota própria (`/pacientes/[id]`) ou estado da página existente, documentando impacto em URL, voltar do navegador, carregamento e autorização.

**Arquivos prováveis:** `docs/design/fluxo-paciente.md` (novo), `src/app/(app)/pacientes/pacientes.tsx`, `src/app/(app)/prontuario/painel.tsx`, `src/shared/ui/app-shell/contexto.ts`.

**Critérios de aceite:**

- [x] Fluxo define abas, ações, navegação de retorno e estados vazio/erro/carregando.
- [x] Matriz por perfil define visibilidade de Prontuário, Financeiro, Arquivos e notas privadas.
- [x] A proposta usa apenas dados permitidos pelo servidor e não cria atalhos que contornem autorização.
- [x] A escolha de rota/estado é documentada antes de alterar componentes.

**Dependências:** D-0.1.

## Fase 1 — Base visual compartilhada

### D-1.1 — Atualizar tokens de cor, tipografia e espaçamento

**Descrição:** aplicar a paleta e a escala definidas em D-0.1 a variáveis semânticas, mantendo nomes que os módulos já consomem ou migrando-os de forma controlada.

**Arquivos prováveis:** `src/shared/ui/tokens.css`, `src/app/globals.css`.

**Critérios de aceite:**

- [x] Tokens de texto, fundo, superfície, borda, ação, foco e status têm usos definidos.
- [x] Telas existentes continuam legíveis durante a migração; nenhum texto depende só de cor para comunicar estado.
- [x] Não há valores de cor duplicados sem justificativa nos componentes compartilhados.
- [x] Lint, typecheck e build passam.

**Dependências:** D-0.1.

### D-1.2 — Criar a nova barra superior

**Descrição:** refatorar o cabeçalho comum para a faixa roxa da referência, exibindo marca AM Saúde Integrada, título/contexto da página e ações reais da conta. Preservar saída, breadcrumbs, atalhos e permissões.

**Arquivos prováveis:** `src/shared/ui/app-shell/AppShell.tsx`, `AppShell.css`, `src/shared/ui/icones.tsx`.

**Critérios de aceite:**

- [x] Cabeçalho aparece nas rotas autenticadas sem duplicar ações da página.
- [x] Ações sem funcionalidade não são mostradas; controles têm nome acessível e foco visível.
- [x] Em 375 px, ações continuam alcançáveis sem rolagem horizontal.
- [x] Sair, breadcrumbs e navegação por teclado funcionam.

**Dependências:** D-1.1.

### D-1.3 — Converter a lateral para trilho compacto

**Descrição:** adaptar a navegação lateral para ícones com indicação clara de seção ativa, mantendo rótulos por tooltip e alternativa visível/legível. Conservar o menu financeiro e o acesso a todos os módulos autorizados.

**Arquivos prováveis:** `src/shared/ui/app-shell/AppShell.tsx`, `AppShell.css`, `contexto.ts`.

**Critérios de aceite:**

- [x] Todos os destinos atuais permanecem acessíveis por mouse, toque e teclado.
- [x] Ícones isolados têm nome acessível; item ativo é identificável sem depender só da cor.
- [x] Menu móvel abre/fecha, prende e devolve foco corretamente.
- [x] Submenus não desaparecem quando o trilho está compacto.

**Dependências:** D-1.2.

### D-1.4 — Padronizar abas, botões, alertas e superfícies

**Descrição:** acrescentar variações reutilizáveis para abas horizontais, cabeçalhos de seção, botões primário/secundário, etiquetas, painéis e notificações; evitar classes globais que alterem formulários sem intenção.

**Arquivos prováveis:** `src/shared/ui/componentes.tsx`, `componentes.css`, `src/shared/ui/notificacoes/`, `src/shared/ui/tokens.css`.

**Critérios de aceite:**

- [x] Abas indicam seção atual e têm semântica adequada a navegação ou troca de painel.
- [x] Componentes têm estados hover, foco, disabled, erro e carregamento coerentes.
- [x] Nenhuma regra global quebra controles de Agenda, Pacientes ou Financeiro.
- [x] Variantes podem ser usadas em pelo menos duas telas sem copiar CSS.

**Dependências:** D-1.1.

## Fase 2 — Espaço do paciente (prioridade visual)

### D-2.1 — Separar listagem e área de detalhe do paciente

**Descrição:** reorganizar a composição atual da página de pacientes conforme D-0.2, preservando busca, filtros, paginação, cadastro, edição e vínculo profissional. A listagem deve abrir claramente o espaço do paciente.

**Arquivos prováveis:** `src/app/(app)/pacientes/pacientes.tsx`, `pacientes.css`, `page.tsx`; rota de detalhe apenas se D-0.2 a escolher.

**Critérios de aceite:**

- [x] Busca, filtros, cadastro e edição continuam operando e exibindo erros de campo.
- [x] Selecionar, fechar e voltar ao paciente mantém uma URL/navegação previsível.
- [x] Dados não aparecem antes da autorização da consulta correspondente.
- [x] Lista e detalhe cabem em desktop e mobile sem rolagem horizontal.

**Dependências:** D-0.2, D-1.3, D-1.4.

### D-2.2 — Criar cabeçalho do paciente

**Descrição:** montar nome, identificação curta, contatos essenciais e ações autorizadas no topo do detalhe. Usar iniciais ou símbolo neutro quando não houver foto; não importar avatar da referência.

**Arquivos prováveis:** `src/app/(app)/pacientes/pacientes.tsx`, `pacientes.css`, componente local novo se necessário.

**Critérios de aceite:**

- [x] Nome social tem apresentação correta; dados longos e ausentes não quebram o layout.
- [x] Ações como Editar e Agendar aparecem somente para perfis autorizados.
- [x] Alertas clínicos não são inferidos nem expostos a recepção/financeiro.
- [x] Cabeçalho se reorganiza em uma coluna no mobile.

**Dependências:** D-2.1.

### D-2.3 — Introduzir abas do espaço do paciente

**Descrição:** distribuir Resumo, Atendimentos, Prontuário, Arquivos e Financeiro conforme D-0.2, usando destinos ou painéis reais; preservar a área clínica existente sem misturá-la com notas privadas.

**Arquivos prováveis:** `src/app/(app)/pacientes/`, `src/app/(app)/prontuario/painel.tsx`, `src/shared/ui/componentes.tsx`.

**Critérios de aceite:**

- [x] Aba selecionada e conteúdo correspondente são identificáveis por leitor de tela e teclado.
- [x] Abas sem permissão não aparecem e acesso direto à rota continua bloqueado pelo servidor.
- [x] Recarregar/voltar não perde o contexto do paciente quando D-0.2 exigir persistência na URL.
- [x] Nenhuma aba contém placeholder que pareça funcional.

**Dependências:** D-2.2.

### D-2.4a — Consultar próximos atendimentos com escopo do paciente

**Descrição:** criar leitura limitada das sessões futuras abertas do paciente, validando no servidor acesso ao cadastro e à agenda. Para profissionais, restringir à própria agenda; retornar somente data/hora, profissional, serviço, modalidade e status permitidos, com fuso da clínica.

**Arquivos prováveis:** `src/modules/pacientes/application/proximos-atendimentos.ts`, testes de autorização e filtros.

**Critérios de aceite:**

- [x] Consulta exige permissão para o paciente e para a agenda, incluindo vínculo vigente quando aplicável.
- [x] Sessões de outra clínica/profissional, passadas, canceladas ou remarcadas não entram no resultado.
- [x] Resultado é limitado, ordenado e não contém campos clínicos, financeiros ou link da teleconsulta.

**Dependências:** D-2.3.

### D-2.4 — Montar resumo cadastral e próximos atendimentos

**Descrição:** criar duas áreas como na referência: dados pessoais/contato e próximos horários permitidos. Reutilizar consultas existentes; se faltar dado, registrar uma tarefa de dados separada antes de exibir a seção.

**Arquivos prováveis:** `src/app/(app)/pacientes/arquivos-historico.tsx`, `pacientes.tsx`, `pacientes.css`, módulos de aplicação existentes.

**Critérios de aceite:**

- [x] Informações mostradas têm fonte identificável e não usam datas ou sessões fictícias.
- [x] Próximos atendimentos indicam data/hora no fuso da clínica, profissional e status permitidos.
- [x] Estado sem sessões orienta a próxima ação disponível.
- [x] Dados sensíveis não entram em HTML de perfil sem permissão.

**Dependências:** D-2.4a.

### D-2.5 — Adaptar indicadores e histórico do paciente

**Descrição:** adicionar uma faixa de indicadores clínicos/operacionais realmente existentes e organizar a busca do histórico abaixo do resumo. Usar métricas da clínica, como sessões realizadas e faltas; não copiar vacinas/cirurgias da imagem.

**Arquivos prováveis:** `src/app/(app)/pacientes/arquivos-historico.tsx`, `pacientes.tsx`, `pacientes.css`.

**Critérios de aceite:**

- [x] Cada métrica tem definição e origem documentadas; ausência de dado é mostrada como indisponível, não zero inventado.
- [x] Histórico preserva busca, paginação e links existentes.
- [x] Os números são legíveis sem cor e as ações não se repetem em cada indicador.
- [x] Perfis sem acesso clínico não recebem contagens que revelem conteúdo restrito.

**Dependências:** D-2.4.

### D-2.6 — Integrar prontuário ao novo espaço visual

**Descrição:** aplicar cabeçalho, abas e superfícies ao painel de prontuário, mantendo avaliação fisioterapêutica, acompanhamento, documentos e notas de psicologia em áreas separadas.

**Arquivos prováveis:** `src/app/(app)/prontuario/page.tsx`, `painel.tsx`, `psicologia.tsx`, `avaliacoes.tsx`, `prontuario.css`.

**Critérios de aceite:**

- [x] O prontuário abre com o paciente correto e mantém a navegação de retorno.
- [x] Notas privadas são exibidas exclusivamente ao autor e nunca aparecem no resumo público do paciente.
- [x] Criação/edição de registros, anexos e documentos mantém confirmações e erros existentes.
- [x] Conteúdo extenso continua legível em telas pequenas.

**Dependências:** D-2.3, D-2.5.

## Fase 3 — Aplicar a linguagem aos demais módulos

### D-3.1 — Harmonizar calendário da Agenda

**Descrição:** adaptar cabeçalho, filtros, grade diária/semanal e cartões de sessão aos tokens e componentes novos; manter todas as ações do calendário.

**Arquivos prováveis:** `src/app/(app)/agenda/agenda.css`, `agenda.tsx`, `page.tsx`.

**Critérios de aceite:**

- [ ] Filtros, detalhes da sessão e atalhos para agendamento e apoio continuam acessíveis.
- [ ] Status e conflitos são compreensíveis sem depender apenas de cor.
- [ ] Grade e filtros não têm sobreposição nem rolagem horizontal em 375 px.
- [ ] Abrir sessão e voltar ao calendário mantém o contexto.

**Dependências:** D-1.4, D-2.3.

### D-3.2 — Harmonizar recebimentos, cobranças e caixa

**Descrição:** aplicar hierarquia de títulos, filtros, tabelas e ações aos lançamentos financeiros do dia a dia, sem mudar valores nem regras.

**Arquivos prováveis:** `src/app/(app)/financeiro/recebimentos/`, `cobrancas/`, `caixa/`, `inadimplencia/`.

**Critérios de aceite:**

- [ ] Valor, vencimento, status e ações têm leitura clara em desktop e mobile.
- [ ] Filtros e operações de recebimento/cobrança continuam funcionando.
- [ ] Perfis sem permissão não veem totais financeiros.
- [ ] Lint e typecheck passam nas rotas alteradas.

**Dependências:** D-1.4, D-2.3.

### D-3.3 — Harmonizar mensalidades e pacotes

**Descrição:** adaptar listas, saldos, períodos e formulários de mensalidades e pacotes aos componentes compartilhados.

**Arquivos prováveis:** `src/app/(app)/financeiro/mensalidades/`, `pacotes/`, `precos/`.

**Critérios de aceite:**

- [ ] Saldo, cobertura, competência e preço têm rótulo e unidade explícitos.
- [ ] Ações existentes e mensagens de erro permanecem acessíveis.
- [ ] Tabelas não cortam valores no mobile.
- [ ] Lint e typecheck passam nas rotas alteradas.

**Dependências:** D-1.4.

### D-3.4 — Harmonizar repasses e recibos

**Descrição:** adaptar a apresentação de apuração, liquidação e recibos sem modificar cálculos ou documentos gerados.

**Arquivos prováveis:** `src/app/(app)/financeiro/repasses/`, `recibos/`, `src/app/(app)/meus-repasses/`.

**Critérios de aceite:**

- [ ] Apuração e valor líquido continuam distinguíveis visualmente.
- [ ] Download e conferência de recibos permanecem encontráveis.
- [ ] Profissional vê somente os repasses autorizados.
- [ ] Lint e typecheck passam nas rotas alteradas.

**Dependências:** D-1.4.

### D-3.5 — Harmonizar telas de correção financeira

**Descrição:** aplicar o padrão às telas de correção mensal e avulsa, preservando passos de conferência e confirmação.

**Arquivos prováveis:** `src/app/(app)/financeiro/correcoes-mensais/`, `correcoes-avulsas/`.

**Critérios de aceite:**

- [ ] Cada operação destrutiva mantém contexto, justificativa e confirmação existentes.
- [ ] Erro e sucesso são apresentados junto à ação correspondente.
- [ ] Conteúdo cabe no mobile sem ocultar controles.
- [ ] Lint, typecheck e testes pertinentes passam.

**Dependências:** D-1.4, D-3.2.

### D-3.6 — Harmonizar Dashboard e página principal de Relatórios

**Descrição:** usar a nova linguagem visual em métricas, tabelas, filtros e estados de erro/carregamento, conservando o escopo dos dados por perfil.

**Arquivos prováveis:** `src/app/(app)/dashboard/`, `src/app/(app)/relatorios/page.tsx` e componentes da página principal.

**Critérios de aceite:**

- [ ] Números têm rótulo, período e unidade claros.
- [ ] Visualização não adiciona dados fictícios nem altera fórmulas.
- [ ] Tabelas e filtros funcionam com teclado e mobile.
- [ ] Conteúdo restrito não é exibido em perfil de acesso parcial.

**Dependências:** D-1.4.

### D-3.7 — Harmonizar Equipe e início autenticado

**Descrição:** adaptar listagem/cadastro de profissionais e página inicial autenticada à nova navegação, com densidade adequada a cada tela.

**Arquivos prováveis:** `src/app/(app)/equipe/`, `src/app/(app)/acesso/`.

**Critérios de aceite:**

- [ ] Cadastro de profissionais mantém validações e ajuda de preenchimento.
- [ ] Todos os módulos autorizados continuam acessíveis pelo início autenticado.
- [ ] Não há links quebrados ou atalhos duplicados.
- [ ] Lint e typecheck passam nas rotas alteradas.

**Dependências:** D-1.3, D-1.4.

### D-3.8 — Harmonizar login e segurança da conta

**Descrição:** adaptar login, recuperação, convite, definição de senha e MFA à mesma identidade visual, mantendo a navegação pública separada da área autenticada.

**Arquivos prováveis:** `src/app/login/`, `src/app/recuperar-acesso/`, `src/app/definir-senha/`, `src/app/(app)/seguranca/`.

**Critérios de aceite:**

- [ ] Login e recuperação não mostram navegação restrita.
- [ ] Convite, redefinição e MFA mantêm mensagens e ações existentes.
- [ ] Erros têm instrução específica e foco acessível.
- [ ] Lint e typecheck passam nas rotas alteradas.

**Dependências:** D-1.4.

### D-3.9 — Harmonizar formulário de agendamento

**Descrição:** aplicar os componentes compartilhados às etapas de sessão avulsa e série recorrente, incluindo prévia e erros de validação.

**Arquivos prováveis:** `src/app/(app)/agenda/nova/`.

**Critérios de aceite:**

- [ ] Campos obrigatórios e erros continuam próximos dos controles.
- [ ] Prévia de recorrência mantém data, horário, conflitos e quantidade legíveis.
- [ ] Confirmar não fica disponível quando a prévia aponta impedimentos.
- [ ] Formulário cabe em 375 px e funciona por teclado.

**Dependências:** D-1.4, D-3.1.

### D-3.10 — Harmonizar apoio e configuração da Agenda

**Descrição:** adaptar bloqueios, lista de espera, serviços, salas e horários à mesma linguagem visual.

**Arquivos prováveis:** `src/app/(app)/agenda/apoio/`, `configuracao/`.

**Critérios de aceite:**

- [ ] Criar, editar e remover itens mantém as confirmações existentes.
- [ ] Erros de disponibilidade e conflito continuam visíveis.
- [ ] Listas e formulários cabem em mobile.
- [ ] Lint e typecheck passam nas rotas alteradas.

**Dependências:** D-1.4, D-3.1.

### D-3.11 — Harmonizar operações financeiras complementares

**Descrição:** aplicar o padrão às telas de legado, automação, estornos, liberação de recibos e ressarcimento, sem alterar cálculos nem autorizações.

**Arquivos prováveis:** `src/app/(app)/financeiro/legado/`, `automacao-avulsas/`, `estornos-compartilhados/`, `liberacoes-recibos/`, `ressarcimentos-pacotes/`.

**Critérios de aceite:**

- [ ] Ações sensíveis preservam resumo, justificativa e confirmação existentes.
- [ ] Estados de erro/sucesso aparecem junto à operação correspondente.
- [ ] Conteúdo cabe no mobile sem ocultar controles.
- [ ] Lint, typecheck e testes pertinentes passam.

**Dependências:** D-1.4, D-3.5.

### D-3.12 — Harmonizar detalhe e edição de séries da Agenda

**Descrição:** adaptar o detalhe da série recorrente, exceções e remarcações ao novo padrão, mantendo a prévia das alterações.

**Arquivos prováveis:** `src/app/(app)/agenda/series/[id]/`.

**Critérios de aceite:**

- [ ] Cabeçalho identifica série, frequência e período sem ambiguidade.
- [ ] Alterar uma ocorrência ou a série inteira continua distinguível.
- [ ] Prévia de conflitos e mensagens de erro permanecem visíveis.
- [ ] Navegação de volta à Agenda conserva contexto.

**Dependências:** D-3.1, D-3.9.

### D-3.13 — Harmonizar exportação clínica própria

**Descrição:** aplicar a identidade visual ao fluxo de conferência e exportação dos próprios registros clínicos do profissional, sem mudar as regras de acesso ou o conteúdo exportado.

**Arquivos prováveis:** `src/app/(app)/privacidade/clinica/`.

**Critérios de aceite:**

- [ ] Fontes de dados, exclusões e consequência da exportação são legíveis antes da confirmação.
- [ ] Decisão e confirmações existentes permanecem explícitas.
- [ ] Acesso continua restrito aos profissionais autorizados; notas privadas não entram na exportação.
- [ ] Formulários funcionam por teclado e em 375 px.

**Dependências:** D-1.4.

### D-3.14 — Harmonizar solicitações de dados pessoais

**Descrição:** adaptar a fila e o detalhe de solicitações de exportação, correção e descarte, evidenciando estado e próximos passos sem expor dados além do necessário.

**Arquivos prováveis:** `src/app/(app)/privacidade/solicitacoes/`.

**Critérios de aceite:**

- [ ] Estado, prazo e ação disponível ficam claros em cada solicitação.
- [ ] Dados sensíveis não são mostrados em listagens desnecessariamente.
- [ ] Download/exportação e confirmações mantêm o comportamento existente.
- [ ] Tabela ou lista funciona em mobile e com teclado.

**Dependências:** D-1.4, D-3.13.

### D-3.15 — Harmonizar fila de Relatórios

**Descrição:** adaptar a tela de solicitações e downloads de relatórios, inclusive processamento, falha e expiração.

**Arquivos prováveis:** `src/app/(app)/relatorios/fila/`.

**Critérios de aceite:**

- [ ] Cada relatório mostra tipo, período, estado e ação autorizada.
- [ ] Estado em processamento não parece download concluído.
- [ ] Erros e expiração têm orientação objetiva.
- [ ] Acesso e conteúdo continuam limitados pelo perfil.

**Dependências:** D-3.6.

### D-3.16 — Harmonizar página inicial pública

**Descrição:** adaptar a página `/` à identidade revisada, mantendo seu papel de entrada para a equipe e sem apresentar dados do sistema antes do login.

**Arquivos prováveis:** `src/app/page.tsx`, `src/app/globals.css`.

**Critérios de aceite:**

- [ ] Marca, tipografia e cores combinam com o acesso autenticado.
- [ ] Chamada para login continua clara e funcional.
- [ ] Página não apresenta métricas, pacientes ou ações internas.
- [ ] Layout funciona em 375 px, com teclado e foco visível.

**Dependências:** D-1.1, D-3.8.

## Fase 4 — Fechamento

### D-4.1 — Revisar acessibilidade e responsividade

**Descrição:** percorrer rotas alteradas por teclado e leitor de tela, revisar foco, contraste, zoom 200%, espaçamento, alvos de toque, tabelas e diálogos. Corrigir falhas encontradas em tarefas localizadas.

**Arquivos prováveis:** CSS e componentes das fases 1–3; `docs/design/referencia-gestaods.md`.

**Critérios de aceite:**

- [ ] Nenhuma rota principal exige mouse para concluir sua ação central.
- [ ] Foco permanece visível; diálogos e menu devolvem foco ao fechar.
- [ ] Conteúdo não é cortado em 375 px nem com zoom 200%.
- [ ] Combinações críticas de cor atendem WCAG AA; movimento reduzido é respeitado.

**Dependências:** D-3.1, D-3.2, D-3.3, D-3.4, D-3.5, D-3.6, D-3.7, D-3.8, D-3.9, D-3.10, D-3.11, D-3.12, D-3.13, D-3.14, D-3.15, D-3.16.

### D-4.2 — Validar regressões funcionais por perfil

**Descrição:** conferir os caminhos críticos como admin, recepção, psicólogo, fisioterapeuta e financeiro com dados fictícios; comparar acessos antes/depois da refatoração.

**Arquivos prováveis:** `tests/e2e/`, `tests/unit/`, `docs/design/validacao.md` (novo), componentes corrigidos.

**Critérios de aceite:**

- [ ] Cadastro/edição de paciente, agendamento, prontuário autorizado e cobrança continuam executáveis.
- [ ] Acesso indevido a nota privada, documento ou financeiro continua negado no servidor e na interface.
- [ ] Lint, typecheck, testes pertinentes e build passam.
- [ ] Resultado e pendências são registrados sem dados de pacientes reais.

**Dependências:** D-4.1.

### D-4.3 — Preparar prévia para avaliação da pessoa usuária

**Descrição:** publicar a refatoração conforme o processo existente e registrar um roteiro curto de revisão visual e funcional, sem capturas de tela automáticas.

**Arquivos prováveis:** `docs/design/validacao.md`, configuração de prévia existente, `task-design.md`.

**Critérios de aceite:**

- [ ] Prévia abre em desktop e celular com conta de teste autorizada.
- [ ] Roteiro indica como avaliar navegação, espaço do paciente, prontuário, agenda e financeiro.
- [ ] Feedback recebido vira tarefa específica; itens aprovados são marcados neste arquivo.
- [ ] Link da prévia e commit correspondente são registrados.

**Dependências:** D-4.2.

## Fora do escopo desta refatoração

- Copiar marca, ilustrações, textos, pacientes ou funcionalidades da GestãODS.
- Criar novos diagnósticos, alertas clínicos, permissões ou métricas para preencher espaços do layout.
- Alterar regras de agenda, prontuário ou financeiro sem tarefa funcional separada.
