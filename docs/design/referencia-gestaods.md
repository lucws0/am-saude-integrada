# Referência visual para a AM Saúde Integrada

- **Tarefa:** D-0.1 de `task-design.md`
- **Fonte:** [captura do prontuário GestãODS](https://www.gestaods.com.br/wp-content/uploads/2024/03/gestaods-sistema-medico-PRONTUARIO-1-1.png)
- **Escopo:** interface de uso real da clínica; dados e regras atuais permanecem como fonte de verdade.

## O que adaptar

| Região da captura            | Decisão para AM Saúde Integrada                                                                                                                    | Área atual                                                   |
| ---------------------------- | -------------------------------------------------------------------------------------------------------------------------------------------------- | ------------------------------------------------------------ |
| Barra superior roxa          | Marca AM, contexto da página, conta e ações já existentes, sem contadores inventados                                                               | `src/shared/ui/app-shell/AppShell.tsx`, `AppShell.css`       |
| Navegação lateral estreita   | Trilho claro com ícones, nome acessível e submenus ainda navegáveis                                                                                | `AppShell.tsx`, `contexto.ts`, `AppShell.css`                |
| Nome do paciente e etiquetas | Cabeçalho com nome social quando informado, situação administrativa e ações permitidas; etiquetas clínicas somente mediante autorização específica | `src/app/(app)/pacientes/pacientes.tsx`, `pacientes.css`     |
| Abas do paciente             | Resumo, Atendimentos, Prontuário, Arquivos e Financeiro conforme perfil e recursos do servidor                                                     | `pacientes/`, `prontuario/`, `src/shared/ui/componentes.tsx` |
| Resumo em colunas            | Dados de contato à esquerda, próximos atendimentos à direita quando houver fonte autorizada                                                        | `pacientes.tsx`, `arquivos-historico.tsx`                    |
| Linha de indicadores         | Comparecimentos, faltas e sessões abertas já calculados por paciente                                                                               | `src/modules/pacientes/application/arquivos-historico.ts`    |
| Busca do histórico           | Manter paginação e fontes permitidas; apresentar abaixo do resumo                                                                                  | `arquivos-historico.tsx`                                     |

## O que não reproduzir

- Logo, avatar ilustrado, ícones, texto e identidade da GestãODS.
- Etiquetas de diagnósticos, alergias ou preferências mostradas na captura: o produto não dispõe de uma fonte geral autorizada para isso. Uma nota psicológica privada nunca vira etiqueta pública.
- Vacinas, cirurgias, marketing, orçamentos e outros módulos ausentes do produto.
- Números, notificações ou ações que não tenham endpoint ou permissão correspondente.
- Botão de compartilhamento geral de prontuário: acesso clínico depende de perfil, vínculo e autoria.

## Tokens finais propostos

Os nomes semânticos existentes em `src/shared/ui/tokens.css` devem ser mantidos durante a migração. Cores de estado preservam seu significado; roxo identifica navegação e ação principal.

| Papel            | Valor     | Uso                                                      |
| ---------------- | --------- | -------------------------------------------------------- |
| Primária         | `#7A35A8` | Barra superior e botão principal                         |
| Primária escura  | `#59237F` | Hover, foco sobre fundo claro e texto em destaque suave  |
| Primária suave   | `#F1EAF7` | Estado ativo discreto e informação contextual            |
| Fundo            | `#F6F7F9` | Área externa do conteúdo                                 |
| Superfície       | `#FFFFFF` | Painéis e formulários                                    |
| Texto            | `#222A35` | Texto principal                                          |
| Texto secundário | `#59616B` | Ajuda, metadados e rótulos secundários                   |
| Borda            | `#DDE2E8` | Separação de regiões                                     |
| Atenção/edição   | `#B9512D` | Ação pontual, com rótulo; não substituir aviso semântico |
| Erro             | `#A23A4B` | Erro e ação destrutiva                                   |
| Informação       | `#275D78` | Informações e links secundários                          |

Contraste calculado pela fórmula WCAG para as combinações previstas de texto: branco/primária **7,24:1**, branco/primária escura **10,65:1**, texto/superfície **14,48:1**, texto/fundo **13,51:1**, primária escura/primária suave **9,05:1**, texto secundário/superfície **6,27:1**, branco/atenção **4,91:1**, branco/erro **6,48:1** e branco/informação **7,18:1**. Todas superam 4,5:1 para texto comum. Hover, disabled e novos pares de cores precisam de nova conferência na tarefa que os introduzir.

## Medidas, tipografia e estados

- Manter a fonte já carregada no projeto nesta primeira etapa; corpo em 15–16 px, textos auxiliares nunca abaixo de 14 px, título de paciente em 28–32 px no desktop e 24–28 px no mobile. Usar pesos 400, 600 e 700 com hierarquia clara.
- Desktop: barra superior de 68 px; trilho lateral de 72 px; conteúdo com largura máxima de 1440 px e respiro lateral de 24–32 px. Informações do paciente em duas colunas com proporção aproximada de 3:2; abas e indicadores ocupam a largura disponível.
- Tablet (768 px): manter o conteúdo em uma coluna quando os campos não couberem; abas podem rolar horizontalmente com indicação de continuidade, sem cortar controles.
- Mobile (375 px): barra superior compacta, menu acionável e devolução de foco; conteúdo em uma coluna; alvos de toque de pelo menos 44 × 44 px; nenhuma rolagem horizontal da página.
- Estados obrigatórios: vazio com próximo passo, carregamento sem revelar dado anterior de outro paciente, erro junto à ação, seleção de aba identificável por texto/posição além de cor, foco visível, `prefers-reduced-motion` e zoom de 200%.
- Evitar animação decorativa; movimento apenas para informar abertura, fechamento ou atualização de conteúdo.

## Inventário de fontes de dados

| Elemento do futuro resumo                                            | Disponibilidade atual                                                                                                     | Regra de apresentação                                                                                                                                                       |
| -------------------------------------------------------------------- | ------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------------------------------- |
| Nome, nome social, nascimento, telefone, e-mail, endereço e situação | `PacienteDetalhe` em `src/modules/pacientes/application/pacientes.ts`, consultado por `/api/pacientes/[id]`               | Mostrar somente após autorização de `pacienteAdministrativo/ler`; ocultar campos ausentes com rótulo claro                                                                  |
| Vínculos e consentimentos                                            | `/api/pacientes/[id]/vinculos` e componente `pacientes/vinculos.tsx`                                                      | Visibilidade conforme escopo retornado pelo servidor                                                                                                                        |
| Anexos                                                               | `/api/pacientes/[id]/anexos` e `ArquivosHistorico`                                                                        | Listar apenas classificações permitidas; download autorizado e auditado                                                                                                     |
| Histórico de cadastro, agenda e financeiro                           | `/api/pacientes/[id]/historico` com fontes filtradas por perfil                                                           | Não misturar eventos financeiros com perfil clínico sem permissão                                                                                                           |
| Comparecimentos, faltas, sessões abertas                             | `resumoSessoes` no histórico do paciente, calculado por `groupBy` de sessões autorizadas                                  | Usar os valores retornados; não inferir a partir da página de histórico paginada                                                                                            |
| Próximos atendimentos do paciente                                    | A consulta geral do calendário não aceita filtro por paciente; histórico só traz eventos e algumas referências de sessões | **Lacuna:** criar consulta específica, autorizada e limitada a esse paciente antes de renderizar a seção; até lá exibir apenas atalho para a Agenda, sem horários fictícios |
| Convênio/plano e foto                                                | Não fazem parte de `PacienteDetalhe` consultado nesta tela                                                                | Não exibir cartão de convênio nem avatar da referência; usar iniciais/símbolo neutro                                                                                        |
| Resumo de prontuário                                                 | `prontuario/painel.tsx` carrega por especialidade e paciente                                                              | Abrir apenas em área clínica; nenhuma nota psicológica privada em resumo compartilhado                                                                                      |
| Indicadores gerais da clínica                                        | `/api/relatorios/dashboard`, consultado em `dashboard/dashboard.tsx`                                                      | Permanecem no Dashboard, não substituir indicadores individuais do paciente                                                                                                 |

## Dependências de CSS observadas

- `src/app/globals.css` importa os tokens e define base global; evitar estilos de elemento que alterem páginas públicas e privadas em conjunto.
- `AppShell.css` controla layout autenticado; alterações em largura do trilho afetam todas as páginas de `(app)`.
- `pacientes.css` também é importado por Agenda, Prontuário e outras telas. Ao alterar seletores compartilhados, revisar os usos em cada importador.
- `componentes.css` define `Botao`, `Selo`, `EstadoTela`, `Dialogo` e `Painel`; adições devem preservar as variantes e semântica existentes.
- `src/shared/ui/notificacoes/` tem estilos próprios e participa do layout autenticado.

## Ordem de execução visual

1. D-0.2 decide fluxo e autorização do espaço do paciente.
2. D-1.1 aplica tokens sem quebrar os módulos existentes.
3. D-1.2 e D-1.3 mudam barra e navegação comuns.
4. D-1.4 cria variações reutilizáveis; D-2.x aplica o espaço do paciente; D-3.x cobre as demais páginas.

Conferência visual final cabe à pessoa usuária na prévia. Verificações automáticas devem inspecionar estrutura, acessibilidade, tipos, testes e compilação sem depender de capturas de tela.
