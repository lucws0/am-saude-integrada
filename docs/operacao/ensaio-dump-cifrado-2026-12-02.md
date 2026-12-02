# Exportação cifrada e restauração — 02/12/2026

## Resultado confirmado

**Aprovado:** dump completo de banco em formato custom, cifra autenticada,
adulteração recusada e restauração no database vazio. A conferência encontrou
estrutura idêntica de **131 tabelas** e contagens iguais em **7 grupos**. Artefato
cifrado: **1.154.562 bytes**. Duração da rodada: **412.402ms (6min52s)**, incluindo
criação da branch, exportação, cifra, restauração e conferência; limpeza posterior.

Branch `br-holy-firefly-bbrpud42` removida e ausência confirmada pela API. Arquivo
cifrado temporário removido e chave temporária descartada. Nenhum backup retido
ou processo agendado foi deixado ativo. Principal preservada.

## Escopo

Ensaio a partir de cópia isolada da branch principal no Neon. Nenhum comando de
restauração foi dirigido à principal. Ferramentas PostgreSQL 18.6 extraídas em
`.local/tools/pg18`, sem instalação no sistema; SHA-256 do pacote conferido com
metadados locais do pacman.

O fluxo executa `pg_dump` em formato custom, cifra o conteúdo com AES-256-GCM,
grava somente a cifra em diretório temporário privado e autentica integralmente
antes de entregar bytes a `pg_restore`. Uma cópia adulterada precisa ser recusada.
A chave é aleatória e temporária, mantida somente em memória durante o ensaio.

O destino é outro database, criado vazio dentro da branch descartável. A origem
da exportação fica congelada nessa branch durante a conferência. Verificam-se
estrutura e contagens antes/depois; não se exibem linhas nem conteúdo clínico.

## Ajustes identificados

As tentativas com dump limitado a `public` mostraram duas limitações: inclusão
de criação do schema já existente no database novo e ausência de `btree_gist`.
O fluxo final exporta o banco inteiro, incluindo a extensão. Usa `--no-owner` e
`--no-acl`; portanto não demonstra recuperação de roles, senhas ou grants.

`pg_restore --clean --if-exists --single-transaction --exit-on-error` é usado
exclusivamente no database recém-criado e conferido vazio na branch do ensaio.
Essas opções não devem ser aplicadas ao banco principal. Uma tentativa incompleta
foi interrompida após identificar a extensão ausente; a branch correspondente e
seu arquivo temporário foram removidos pelo coordenador antes de repetir.

## Limites

- A cópia cifrada e a chave são temporárias e não constituem backup retido.
- Não instala agendamento, retenção, alerta externo ou armazenamento definitivo.
- Não recupera objetos S3 nem cofre de chaves clínicas. A amostra não possui
  anexos na tabela AnexoPrivado, portanto não comprova recuperação de arquivos.
- A restauração permanece no mesmo provedor; não mede perda total do Neon.
- Conferência de estrutura/contagens não é comparação integral de todas as linhas.
- Roles, grants, donos, outras bases do projeto e segredos exigem procedimento
  separado. Não é recuperação completa do sistema nem garantia de RPO/RTO.

## Evidências

`.local/validacao/ensaio-dump-20261202.json` e arquivos `tentativa1`, `tentativa2`
e `tentativa3`, com etapas/limpeza e sem segredos. Registro final contém
`aprovado: true`, `branchRemovida: true` e `copiaTemporariaRemovida: true`.

Referência: [pg_dump PostgreSQL 18](https://www.postgresql.org/docs/18/app-pgdump.html).
