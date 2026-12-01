# Trilha externa de exclusão de contatos — T-7.3

## Escopo

Artefato por comando de descarte, cifrado e autenticado pelo chaveiro existente.
Contém apenas a evidência de IDs removidos, contagem, clínica, paciente e origem;
não copia nomes, telefones ou e-mails. Identificadores continuam sendo informação
restrita. Metadados externos contêm versão, ID do artefato e solicitação de origem.

O arquivo pode ser preservado fora do banco e importado após recuperar um backup
anterior à exclusão. Importar registra a evidência; **não elimina dados**.
`reaplicar_contatos` permanece uma operação separada, auditada e autorizada.

## Exportar e guardar

1. Operador admin autenticado chama o endpoint de solicitações com
   `acao: exportar_trilha_contatos`, `id`, `versao`, `comandoOrigemId`, `chavePedido`
   e `usuarioEsperadoId`, com CSRF/origem válidos. A origem deve ser descarte ou
   importação autenticada da mesma clínica/solicitação/paciente.
2. Preservar somente `resultado.trilha` da resposta. Até 100 IDs por artefato;
   acima disso a exportação é recusada sem truncar. Exportação não revoga a
   evidência original e continua disponível sob bloqueio legal posterior.
3. Guardar em diretório privado (0700, pertencente ao operador), preferencialmente
   no destino externo definido pela operação, usando:

   `node --import tsx scripts/operacao/trilha-contatos.ts guardar /destino-privado/trilha.json`

   O JSON de `resultado.trilha` entra pela entrada padrão. O arquivo é criado com
   modo 0600, sem sobrescrita, e sincronizado. Symlinks e diretórios públicos são
   recusados. O utilitário não lê `.env.local` nem acessa banco/rede.

4. Preservar versões históricas das chaves em cofre separado. Não guardar chave
   junto ao artefato. Perder a chave impede validar/abrir a trilha.

O utilitário valida formato/tamanho/permissões; a autenticidade criptográfica é
verificada no servidor durante a importação. Não há agendamento ou envio automático
para fornecedor externo nesta entrega.

## Importar após recuperação

Antes da importação, conferir o conjunto contra o checkpoint separado conforme
`docs/homologacao/inventario-trilhas.md`. O utilitário detecta divergências do
conjunto aprovado; não prova que todos os descartes foram originalmente exportados.

1. Manter o ambiente recuperado isolado enquanto reconcilia permissões, políticas
   e bloqueios legais atuais. Não liberar produção com base apenas no arquivo.
2. Criar/revisar uma solicitação do mesmo paciente, com identidade verificada,
   categoria `contatos` elegível e sem bloqueio atual. A solicitação original do
   artefato não precisa existir no banco recuperado.
3. Ler o arquivo privado com `lerTrilhaContatos` ou com o comando `ler` do utilitário;
   sua saída é o JSON do envelope para o transporte autenticado, não conteúdo aberto.
4. Chamar `importar_trilha_contatos` com `id`, `versao`, `categoria: contatos`,
   `decisao: elegivel`, `trilha`, `chavePedido` e `usuarioEsperadoId`. O servidor
   autentica a cifra e vincula a evidência à clínica e ao paciente da solicitação.
   Alterar origem, artefato, cifra, finalidade, paciente ou clínica invalida a prova.
5. A resposta indica `operacao: trilha_contatos_importada`, `executado: false`
   e `comandoDescarteId`. Usar esse ID como `comandoOrigemId` em uma chamada separada
   de `reaplicar_contatos`, que revalida autorização, elegibilidade e bloqueios.
6. Conferir a contagem reaplicada e a auditoria. Contatos novos, com outros IDs,
   são preservados. Replay com a mesma chave retorna o resultado anterior; para
   outra restauração, usar outra chave.

## Limites de prontidão

Evidência: **24/24 integrações aprovadas**, saída 0, 105,06s, banco descartável
removido (`.local/validacao/trilha-externa-db.log`). **31 unitários aprovados**
nos contratos/HTTP, cifra e arquivos. O ensaio inicial com savepoint foi recusado
pelas guardas SQL de auditoria; a fixture passou a usar transações separadas,
sem relaxar triggers ou constraints de produção.

Checagem final conferida em 20/11/2026: lint, TypeScript e formatação aprovados
em `npm run check`, conforme `.local/validacao/check-trilha-externa.log`.
A retomada conferiu o resultado existente; não repetiu a regressão completa.

- Não cobre prontuários, notas privadas, dados financeiros, anexos ou objetos S3.
- Não é catálogo completo de exclusões: é necessário inventário externo para
  detectar artefatos ausentes ou antigos. Autenticação prova integridade/origem,
  não completude nem atualidade de um conjunto de arquivos.
- Exclusões antigas sem IDs na trilha não podem ser reconstruídas por inferência.
- Falta integrar armazenamento externo, inventário e reaplicação ao restore físico.
- A prova de retorno a snapshot nos testes reverte a transação de origem e recria
  o estado mínimo anterior em outra transação PostgreSQL, preservando artefato e
  chave fora do banco. Não usa `pg_dump`/`pg_restore` nem comprova RPO/RTO ou produção.
- Não há interface específica de exportação/importação; operações usam a API
  administrativa existente e o utilitário de arquivos.
