# Indicadores e busca do histórico do paciente

**Tarefa:** D-2.5 de `task-design.md`.

## Fonte e definição

Os três indicadores da aba **Atendimentos** usam `resumoSessoes` da consulta autorizada `/api/pacientes/[id]/historico`. A consulta lê `Sessao` e agrupa pelo **estado atual**, limitado ao paciente, à clínica e, para perfil clínico, à agenda do próprio profissional. Esses números não representam diagnósticos, notas de sessão ou documentos clínicos.

| Indicador       | Cálculo                                             |
| --------------- | --------------------------------------------------- |
| Comparecimentos | Sessões com `status = compareceu`                   |
| Faltas          | Sessões com `status = faltou`                       |
| Sessões abertas | Soma de `status = agendado` e `status = confirmado` |

`0` significa contagem real igual a zero no escopo autorizado. Se a consulta falhar ou o acesso for revogado, os indicadores não são exibidos; a interface mostra erro de carregamento. A busca de eventos não altera essas contagens.

## Busca e paginação

A busca por título ou origem é processada no servidor sobre os **eventos autorizados**, antes do cursor de paginação. O texto é limitado a 80 caracteres e corresponde aos rótulos conhecidos dos eventos ou às origens permitidas. O filtro de origem é validado contra as fontes concedidas ao usuário; pedir `financeiro` sem permissão é negado. A paginação conserva texto e origem aplicados; mudar os filtros volta à página mais recente. A aba Financeiro fixa a origem `financeiro` no servidor.

Os detalhes de uma sessão continuam disponíveis somente quando a leitura da Agenda autoriza essa sessão. Notas privadas, diagnósticos e dados do prontuário não entram nesta consulta nem nos indicadores.
