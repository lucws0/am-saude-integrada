# Interface e navegação — T-0.4

Versão 1.0 — 31/10/2026. Estado: referência de interface e protótipo para revisão, sem implementação dos módulos de negócio. O acesso efetivo será aplicado no servidor em T-1.4; esta navegação é apresentação e não substitui autorização.

## Direção e objetivo

Priorizar o trabalho diário da recepção e dos profissionais: localizar o atendimento, identificar paciente/profissional/local, reconhecer situação e executar a próxima ação com segurança. Agenda é a entrada operacional; financeiro é a entrada sugerida para o perfil financeiro após login. O protótipo inicia na agenda para facilitar comparação visual dos perfis.

Verde profundo na navegação, superfícies claras e quentes, títulos em Georgia e corpo em Arial/Helvetica. Não há fontes externas, imagens clínicas ou dependências novas. A tipografia serifada identifica seções; dados, datas, valores e formulários usam fonte sem serifa. Evitar títulos grandes em telas operacionais e preservar espaço para registros.

## Mapa de informação e escopo por perfil

Rotas abaixo são destinos planejados, não endpoints implementados nesta tarefa. No produto final, usar links reais, rota ativa, título único e breadcrumbs quando houver hierarquia. Múltiplos perfis deverão compor ações autorizadas sem ampliar a condição de autoria de notas privadas.

| Área / destino planejado      | Administração                      | Recepção                                     | Psicólogo                              | Fisioterapeuta                         | Financeiro                                           |
| ----------------------------- | ---------------------------------- | -------------------------------------------- | -------------------------------------- | -------------------------------------- | ---------------------------------------------------- |
| Visão geral `/dashboard`      | Operação e financeiro              | Indicadores operacionais integrados à agenda | Meus indicadores                       | Meus indicadores                       | Indicadores financeiros                              |
| Agenda `/agenda`              | Equipe, salas e bloqueios          | Equipe, salas, lista de espera               | Meus atendimentos                      | Meus atendimentos                      | Identificação mínima para cobrança; somente consulta |
| Pacientes `/pacientes`        | Cadastro administrativo            | Cadastro administrativo                      | Pacientes vinculados                   | Pacientes vinculados                   | Identificação mínima de paciente/pagador             |
| Prontuário `/prontuario`      | Sem item no menu pelo perfil admin | Sem item no menu                             | Registros autorizados e notas próprias | Registros autorizados da especialidade | Sem item no menu                                     |
| Financeiro `/financeiro`      | Contas, pagamentos e repasses      | Recebimentos e recibos autorizados           | Minha produção e meu repasse           | Minha produção e meu repasse           | Contas a receber/pagar, caixa e repasses             |
| Relatórios `/relatorios`      | Operacionais/financeiros           | Operacionais                                 | Minha produção                         | Minha produção                         | Financeiros                                          |
| Equipe e permissões `/equipe` | Gerir contas e configuração        | Próprio perfil em conta pessoal              | Próprio perfil em conta pessoal        | Próprio perfil em conta pessoal        | Próprio perfil em conta pessoal                      |

Dentro de Pacientes, separar as abas de identificação, responsáveis/contatos, convênio, histórico administrativo e anexos classificados. Não mostrar uma aba clínica à recepção apenas porque ela abriu o cadastro. Documento clínico não aparece em histórico administrativo ou relatório financeiro.

Dentro do prontuário, a organização final depende de D-04/D-05/D-06 em [decisões assistenciais](../homologacao/decisoes.md). A prévia demonstra separação de registros profissionais, notas privadas e documentos sem conceder leitura administrativa ou presumir que um vínculo profissional basta para toda informação. Nenhum conteúdo clínico real foi incluído.

## Estrutura dos layouts

### Desktop, a partir de 900 px

- Lateral de 244 px com identificação da clínica, módulos permitidos e contexto do usuário.
- Cabeçalho com localização atual e escopo de leitura. Título e ação principal vêm antes dos filtros.
- Agenda: profissional e local, alternador dia/semana, faixa de datas, lista cronológica. A partir de 1200 px, resumo diário e espera ao lado da visão diária; em larguras menores ficam abaixo. Na semana, o calendário ocupa toda a largura e o resumo fica abaixo para preservar a legibilidade.
- Visão semanal em cinco colunas neste protótipo. Calendário completo, fins de semana, datas livres, recorrência e conflitos serão implementados em T-3.4/T-3.5. Colunas de profissionais/salas Premium não são parte deste protótipo.
- Pacientes: busca e linhas de identificação com ação clara de ficha. Prontuário: linha do tempo por registro com estados de rascunho/finalizado/adendo. Financeiro: resumo por período e tabela com vencimento/valor/situação. Relatórios: período, escopo e filtros preservados na exportação futura.

### Tablet e mobile

- Abaixo de 900 px, marca e botão de menu no topo; navegação abre em fluxo e não cobre o conteúdo. Fechar ao escolher um módulo e mover foco para o título.
- Abaixo de 600 px, filtros empilhados, ação principal disponível antes da lista, resumo após os atendimentos. Semana vira lista por dia; não reduzir texto para caber cinco colunas no celular.
- Tabelas financeiras podem rolar dentro de região identificada e focável. A página não deve rolar horizontalmente. Identificação e estados não dependem de hover.
- Diálogo nativo limitado à altura da tela, com rolagem interna e ações que quebram linha. Fechamento por Escape e restauração do foco ao acionador.

## Tokens e componentes

Fonte de verdade: `src/shared/ui/tokens.css`. Valores de cor não devem ser repetidos nos módulos. O CSS inicial foi adaptado para consumir os mesmos tokens; o título grande da página de espera ficou restrito àquela tela.

| Papel               | Tokens / valores iniciais                                                                                                    |
| ------------------- | ---------------------------------------------------------------------------------------------------------------------------- |
| Fundo e superfícies | `--fundo` #f7f6f2; `--superficie` #eef1e9; `--superficie-elevada` #ffffff                                                    |
| Texto               | `--texto` #203e38; `--texto-secundario` #52665f                                                                              |
| Ação                | `--destaque` #315c4f; hover #24483e; texto #ffffff                                                                           |
| Navegação           | `--lateral` #193e35; texto #f4f6ef; secundário #c0d2c5; ativo #315a4a                                                        |
| Bordas              | `--borda` #cfd8d0 para separação; `--borda-controle` #82958b para controles                                                  |
| Foco                | `--foco` #88562a; outline de 3 px, offset de 5 px; na lateral usar texto claro                                               |
| Estados             | Sucesso #245c3c/#e6f2e8; atenção #75551c/#faf0d8; perigo #9b3535/#fbecec; informação #335b78/#eaf1f7; neutro #57615c/#ecefeb |
| Tipografia          | Corpo Arial/Helvetica; título Georgia; base 15 px; apoio 13 px; título operacional fluido de aproximadamente 30–38 px        |
| Espaçamento         | Escala 4, 8, 12, 16, 24, 32 e 48 px                                                                                          |
| Forma               | Raios 6 px/12 px; pílulas apenas para selos; sombra reservada ao diálogo                                                     |
| Movimento           | 140 ms para feedback discreto; respeitar `prefers-reduced-motion`; sem animação obrigatória para compreender carregamento    |

Primitivas implementadas em `src/shared/ui/componentes.tsx`: `Botao` (primário, secundário, discreto e perigo), `Selo` (texto e tom), `EstadoTela` (carregando/vazio/erro/negado) e `Dialogo` (modal nativo com título/descrição, foco modal nativo e circulação explícita de Tab/Shift+Tab). São componentes visuais, sem regras de autorização ou domínio.

Radix continua opção para componentes complexos futuros. Não foi instalado para substituir comportamento nativo já suficiente. Não introduzir um segundo conjunto de tokens ou bibliotecas de ícones para esta etapa.

## Estados e linguagem

| Contexto           | Mensagem ou comportamento de referência                                               | Recuperação                                                                          |
| ------------------ | ------------------------------------------------------------------------------------- | ------------------------------------------------------------------------------------ |
| Carregamento       | “Carregando informações…” e região ocupada `aria-busy`; manter área estável           | Aguardar; módulos reais precisam de timeout e erro recuperável                       |
| Vazio após filtros | “Nenhum resultado neste período”                                                      | “Limpar filtros”; preservar contexto da busca até ação explícita                     |
| Erro de leitura    | “Não foi possível carregar esta tela”                                                 | “Tentar novamente”; sem stack trace ou informação clínica                            |
| Sem permissão      | “Você não tem acesso a estas informações”                                             | “Voltar à agenda”; não revelar nome ou detalhe de recurso protegido                  |
| Confirmação        | “Cancelar esta sessão?” com paciente/horário já autorizados e escopo desta ocorrência | “Manter sessão” / ação explícita; ações de série exigirão escolha de escopo          |
| Sucesso            | Mensagem contextual em região `status`, sem desaparecer antes da leitura              | Permanecer na tela; dispensar manualmente em módulos futuros                         |
| Campo inválido     | Erro próximo ao formulário, preservando valores e identificando campo/descrição       | Corrigir sem perder dados; focar o primeiro campo inválido                           |
| Ação indisponível  | Botão desabilitado com explicação textual próxima                                     | Ex.: exportação indisponível na demonstração; sem botão que parece salvar de verdade |

Rótulos de domínio: Agendado, Confirmado, Compareceu, Faltou, Cancelado e Remarcado; cor sempre acompanha texto. No protótipo há exemplos interativos de agendado, confirmado e cancelado; os demais ficam especificados para a agenda real. “Compareceu” e “Concluir sessão” são ações diferentes; não usar uma como sinônimo da outra.

| Situação da sessão | Tom visual proposto | Distinção textual obrigatória                   |
| ------------------ | ------------------- | ----------------------------------------------- |
| Agendado           | Atenção             | Ainda sem confirmação                           |
| Confirmado         | Sucesso             | Confirmação recebida                            |
| Compareceu         | Informação          | Presença registrada; conclusão é ação separada  |
| Faltou             | Perigo              | Ausência registrada                             |
| Cancelado          | Neutro              | Cancelamento, sem ocultar histórico             |
| Remarcado          | Informação          | Ocorrência original com referência à substituta |

Datas em pt-BR, horário de 24 horas e fuso da clínica visível no contexto de agenda. Valores BRL com separadores locais; formulários reais devem interpretar centavos no servidor. Não colocar diagnóstico em declaração de comparecimento, cobrança ou notificação automática.

## Acessibilidade e interação

- Um `h1` por tela, título que recebe foco após troca de módulo, link “Pular para o conteúdo”.
- Controles com rótulos associados; seletor de perfil e simulador de estado identificados como ferramentas de demonstração, não acesso/autenticação do produto.
- Navegação por teclado, foco visível, seleção por `aria-current`/`aria-pressed`, sem `tabindex` positivo.
- Usar `<dialog>.showModal()` para modalização e Escape, com circulação explícita de Tab/Shift+Tab entre os controles; manter a alternativa de fechar por botão. Testar retorno de foco e preservação de valores.
- Alvo de pelo menos 44 px para ações e campos principais; menus e ações não dependem apenas de ícones.
- Contraste medido nos pares texto/fundo dos tokens. Bordas decorativas não são o único modo de reconhecer um controle.
- Não há modo escuro nesta baseline; não aplicar inversão automática de cores sem validar todos os estados.

## Como revisar o protótipo

Na raiz, com Node/npm da stack:

```bash
AM_EXIBIR_PROTOTIPOS=true npm run dev
```

Abrir `http://127.0.0.1:3000/prototipo`. Se escolher outra porta, ajustar a URL. Sem opt-in, a rota retorna 404. Em produção a rota é sempre 404, mesmo com a variável ativada. A página inicial `/` continua como página de espera.

Todo conteúdo é fixture visual; troca de perfil remonta o espaço e limpa os estados de demonstração. Não há banco, localStorage, API clínica, login ou autorização real. “Confirmar prévia” apenas mostra feedback; cancelamento altera somente o estado em memória da demonstração. Dados e permissões dos módulos reais serão implementados nas tarefas próprias.

Fluxo de revisão: explorar os cinco perfis; abrir cada módulo disponível; alternar dia/semana; filtrar profissional/local; buscar paciente; simular nova sessão e cancelamento; abrir os estados de carregamento, vazio, erro e negado; usar teclado e celular. Pendências assistenciais de T-0.3 continuam sem aprovação implícita.
