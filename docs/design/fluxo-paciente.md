# Fluxo e acesso do espaço do paciente

**Tarefa:** D-0.2 de `task-design.md`. Decisão para orientar D-2.x; esta etapa não muda rotas nem autorizações.

## Escolha de navegação

Criar uma rota autenticada `/pacientes/[id]` para o detalhe. A lista continua em `/pacientes`, com busca, filtros e cadastro. O `id` é UUID; o servidor consulta o paciente com a mesma regra de `pacienteAdministrativo/ler` hoje usada por `/api/pacientes/[id]`. Se não houver acesso ou o registro não existir, não renderizar cabeçalho nem pré-carregar dados privados. A resposta não pode variar para revelar a existência de um paciente fora do escopo.

A aba selecionada fica em `?aba=resumo|atendimentos|arquivos|prontuario|financeiro`; `resumo` é o padrão. Usar links reais para mudar a URL, permitir voltar/avançar no navegador e copiar o endereço. Uma aba inválida volta para `resumo` sem iniciar consultas indevidas. A rota só mostra abas autorizadas e a API de cada conteúdo reautoriza a leitura; esconder um link não substitui controle no servidor.

Para evitar perder a busca ao voltar, a listagem pode passar `retorno` com um **token de estado não sensível** (filtro e página), ou preservar filtros na query de `/pacientes`. Não colocar nome, CPF, telefone, diagnóstico ou conteúdo clínico na URL. `Voltar aos pacientes` deve usar `/pacientes` como destino seguro se não houver histórico. O botão Voltar do navegador deve recuperar a lista e seu contexto quando possível.

## Jornada principal

1. Abrir `/pacientes`; buscar por nome ou CPF; selecionar um item autorizado.
2. Abrir `/pacientes/[id]?aba=resumo`; cabeçalho mostra nome permitido, situação e ações conforme perfil.
3. Mudar de aba por link; cada aba consulta apenas seu recurso. Ao mudar de paciente, limpar dados, erro e carregamento anteriores antes de iniciar nova consulta.
4. Usar `Voltar aos pacientes` ou o botão Voltar do navegador; filtros e posição da listagem retornam quando disponíveis.

## Abas e ações

| Aba          | Origem atual e ação                                                                                                                                                                      | Visibilidade planejada                                                                                                                              |
| ------------ | ---------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------- | --------------------------------------------------------------------------------------------------------------------------------------------------- |
| Resumo       | `/api/pacientes/[id]`, vínculos permitidos e `resumoSessoes` de `/api/pacientes/[id]/historico`                                                                                          | Quem passar em `pacienteAdministrativo/ler` para este paciente                                                                                      |
| Atendimentos | Histórico autorizado de agenda e contadores existentes; próximos horários só após consulta específica por paciente                                                                       | Quem puder ler a Agenda dentro do escopo do paciente; nunca mostrar outro profissional a quem não cabe acesso                                       |
| Arquivos     | `/api/pacientes/[id]/anexos`, com classificações filtradas e download auditado                                                                                                           | Quem receber ao menos uma classificação autorizada; área vazia explica ausência de arquivos sem sugerir acesso a outros                             |
| Prontuário   | Fluxo clínico atual de `/prontuario`, com contexto do paciente e especialidade autorizada                                                                                                | Psicólogo ou fisioterapeuta ativo, vinculado e autorizado; `registroPsicologico` e `fisioterapia` seguem regras distintas                           |
| Financeiro   | Inicialmente, apenas eventos financeiros já presentes no histórico autorizado e link para o módulo financeiro; saldos e cobranças por paciente exigem fonte específica antes de aparecer | Admin quando a API incluir `financeiro` em `fontes`; perfil financeiro puro usa suas páginas existentes porque não tem `pacienteAdministrativo/ler` |

`Editar paciente` aparece para quem tiver `pacienteAdministrativo/alterar`. `Agendar sessão` aparece se a pessoa puder criar agendamento, e o vínculo/horário serão novamente validados na criação. `Baixar arquivo` exige autorização no endpoint de download. Ações indisponíveis não aparecem como botões desabilitados sem explicação.

## Matriz por perfil

Esta tabela descreve **possibilidade**, não acesso automático: clínica, conta ativa, vínculo, autoria e o objeto solicitado continuam a ser verificados pelo servidor. Um usuário com múltiplos perfis recebe a união apenas dos recursos que o autorizador conceder para cada operação.

| Perfil         | Resumo/Atendimentos                                                              | Prontuário                                                               | Arquivos                                | Financeiro no paciente             | Notas psicológicas privadas                         |
| -------------- | -------------------------------------------------------------------------------- | ------------------------------------------------------------------------ | --------------------------------------- | ---------------------------------- | --------------------------------------------------- |
| Admin          | Pacientes da clínica, com agenda autorizada                                      | Não por ser admin; somente se também for profissional clínico autorizado | Classificações que o servidor liberar   | Eventos financeiros permitidos     | Não, salvo se for o psicólogo autor vinculado       |
| Recepção       | Pacientes da clínica, com agenda autorizada                                      | Não                                                                      | Classificações que o servidor liberar   | Sem aba Financeiro no escopo atual | Nunca por perfil de recepção                        |
| Psicólogo      | Apenas pacientes com vínculo assistencial ativo e agenda do próprio profissional | Registros psicológicos autorizados                                       | Classificações permitidas ao seu escopo | Não                                | Apenas notas de sua autoria e do paciente vinculado |
| Fisioterapeuta | Apenas pacientes com vínculo assistencial ativo e agenda do próprio profissional | Fisioterapia autorizada                                                  | Classificações permitidas ao seu escopo | Não                                | Não                                                 |
| Financeiro     | Sem rota administrativa de paciente na política atual                            | Não                                                                      | Não por essa rota                       | Usar módulo financeiro existente   | Não                                                 |

**Regra de nota privada:** a aba Prontuário não revela a existência nem contagem de notas privadas a outros usuários. Mesmo outro psicólogo com vínculo não lê a nota de um autor diferente. Admin e recepção não recebem nota privada em payload, metadado, busca, indicador ou estado vazio.

## Estados de interface

- **Carregando:** esqueleto neutro no conteúdo da nova aba/paciente; não manter dados da pessoa anterior visíveis enquanto a consulta muda.
- **Vazio:** indicar qual seção está sem itens e qual ação autorizada pode gerar um registro. Não mostrar zero como substituto de dado indisponível.
- **Erro de rede:** mensagem específica, opção de tentar novamente e foco no aviso; preservar a aba e a URL.
- **Acesso revogado/registro inexistente:** mensagem genérica ou 404, sem nome, contagem ou detalhes de outro paciente; o link de retorno fica disponível.
- **Sessão expirada:** orientar novo login; não repetir consulta clínica automaticamente após a expiração.
- **Mobile:** abas roláveis ou menu de seções com rótulos completos; foco visível e botão de retorno acessível.

## Lacunas e sequência técnica

- O detalhe atual é estado local de `pacientes.tsx`, sem URL por paciente. D-2.1 deve introduzir a rota e mover a seleção para link, preservando busca, cadastro, edição e tratamento de erro.
- `prontuario/painel.tsx` inicia sem paciente selecionado. D-2.3/D-2.6 devem aceitar um identificador de contexto **sem confiar nele para autorizar** e consultar o prontuário pela especialidade do profissional.
- O calendário geral não filtra por paciente; D-2.4 só poderá mostrar próximos atendimentos após uma tarefa própria de consulta restrita por paciente. Até lá, mostrar atalho para Agenda, não horários fictícios.
- A API de histórico fornece contagens e eventos financeiros conforme perfil, mas não saldo ou cobrança detalhada por paciente. A aba Financeiro não deve prometer esses dados sem uma tarefa de fonte e permissão específica.
- A listagem de anexos já filtra classificações permitidas; D-2.3 deve usar o retorno autorizado da API, inclusive quando a lista estiver vazia.

## Critério de segurança para implementação

Teste direto das rotas e APIs com admin, recepção, psicólogo autor, psicólogo não autor, fisioterapeuta e financeiro. Validar paciente vinculado, não vinculado, troca de clínica, vínculo revogado e sessão expirada. Nenhuma seleção visual, query `aba` ou `pacienteId` pode elevar o escopo retornado pelo servidor.
