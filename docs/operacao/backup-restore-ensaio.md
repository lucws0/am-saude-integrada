# Backup/restore opt-in de ensaio sintético

Os scripts desta entrega automatizam **somente banco PostgreSQL de ensaio local com dados sintéticos**, até 64 MiB de dump em memória. Não são rotina de produção, não copiam objetos S3 ou chaves e não enviam nada a destinos externos. Sem prova do conjunto banco + objetos + chaves, não registrar “backup de produção completo”.

## Barreiras obrigatórias

- Config JSON formato 1, `ambiente=ensaio`, `dados=sinteticos`, `ambienteId` UUID e nome de banco `am_ops_` + 24 hex. Papel proprietário `am_ops_*`, login correspondente, sem superuser, bypass RLS, criação de papéis ou bancos.
- Arquivo de configuração regular do operador, privado (0600), sem symlink. URL vem da variável **nomeada nesse arquivo**, começando AM_OPS e terminando _URL; nunca de DATABASE_URL ou de .env automaticamente.
- URL exclusivamente `postgresql` no loopback, banco/usuário correspondentes, senha presente e sem parâmetros/opções de libpq. Transporte sem TLS está restrito a este loopback de ensaio; nenhuma autorização para produção deriva disso.
- `AM_OPS_OPT_IN=ensaio:<ambienteId>`; token aleatório de 32 bytes em hex em `AM_OPS_OWNER_TOKEN`; chave independente de 32 bytes base64 em `AM_OPS_BACKUP_KEY`. Não usar CLINICAL_KEYRING/NEXTAUTH_SECRET como chave de backup.
- Os dois bancos, provisionados especificamente pelo operador, devem ter comentário de propriedade `am-ops:ensaio:<ambienteId>:<sha256-do-token>`. Nome, proprietário, usuário atual e marcador são verificados com SQL antes do dump/restore. O token é segredo; o marcador deve continuar restrito à administração. Nenhum banco preexistente é adotado/renomeado/marcado pelo script.
- Lock consultivo por banco serializa esses scripts. Não impede escritores que ignoram o lock: manter ensaio offline e sem clientes concorrentes.
- Restore exige **outro banco** no mesmo ambiente, vazio de relações, funções e schemas não sistêmicos. Não há clean, DROP, CASCADE, disable triggers ou migração automática. Restauração usa `pg_restore --single-transaction --exit-on-error`, sem proprietário/ACL/comentários/security labels do dump.

`infra/operacao/ensaio.example.json` é apenas modelo sem segredo, não configuração utilizável. Copiar para diretório privado ignorado pelo Git, chmod 0600, trocar identidades. Preparar dois bancos descartáveis (origem e destino), com nomes distintos, mesmo ambienteId/token/chave e configurações separadas; o principal deve coordenar esse provisionamento no slot DB. O papel administrador que cria os bancos não deve ser usado para executar os scripts. Criar na origem apenas tabela e linhas fictícias identificadas como ensaio; não extrair dados de paciente de uma prévia ou produção.

## Comandos após provisionamento e slot exclusivo

Não executar no ambiente persistente. Ferramentas pg_dump/pg_restore compatíveis com a versão PostgreSQL precisam estar no PATH confiável do operador, assim como Node/tsx do lockfile. Os scripts não baixam executáveis. Credenciais entram em ambiente protegido/gerenciador do operador, nunca como argv ou URL impressa. Os exemplos abaixo contêm só caminhos fictícios:

```sh
node --import tsx scripts/operacao/backup.ts /caminho/privado/origem.json /caminho/privado/copia.amops
node --import tsx scripts/operacao/restore.ts /caminho/privado/destino.json /caminho/privado/copia.amops
```

Diretório da cópia deve ser privado (0700), pertencente ao operador e sem symlinks. Backup recusa arquivo existente e grava apenas cifra em arquivo 0600. Credenciais não aparecem nos argumentos pg_dump/pg_restore, stdout ou mensagens de erro. O ambiente do subprocesso não herda PGSERVICE, PGOPTIONS, passfile, DATABASE_URL ou outros segredos da aplicação. O dump é formato custom; cifra AES-256-GCM com nonce aleatório e cabeçalho autenticado. Cabeçalho revela apenas formato/ambienteId/nome sintético de origem/data/nonce, sem linhas ou credenciais. A chave fica fora do arquivo; sem ela, a cópia não é recuperável.

Restore valida GCM integralmente **antes** de entregar conteúdo ao pg_restore, rejeita mesmo nome de banco, ambiente diferente, chave errada ou arquivo adulterado/truncado. Nenhum plaintext é gravado em arquivo temporário. Memória pode conter dump completo durante execução: não usar em máquina compartilhada não confiável, crash dumps ou dados reais. Logs só registram sucesso genérico/recusa, sem dump nem stderr do PostgreSQL.

Para um ensaio automatizado limitado, provisionar a origem apenas com `infra/operacao/fixture-sintetica.sql` e manter o destino vazio. Depois, com o slot DB autorizado:

```sh
node --import tsx scripts/operacao/ensaio.ts /caminho/privado/origem.json /caminho/privado/destino.json /caminho/privado/copia.amops
```

Esse comando confere duas linhas fictícias literais na origem, checa alvo vazio, executa backup/restore e confere as mesmas linhas no destino. Falha não remove nem recria os bancos. A conferência dessas duas linhas não certifica todas as tabelas de uma aplicação; o rótulo `dados=sinteticos` é declaração do operador, não um classificador automático. Usar exclusivamente bancos novos de ensaio, nunca marcar um banco preexistente como fictício.

Após restore, conferir com consultas explícitas: número de linhas, valores fictícios conhecidos, constraints e ausência de dados reais; registrar IDs sintéticos dos bancos, versão das ferramentas, instante, hashes da cópia, resultados e duração em evidência privada. Não registrar token/chave/senha. Encerrar clientes e remover ambos os bancos somente após revalidar proprietário e marcador; essa remoção não foi automatizada. Definir RPO/RTO, periodicidade e prova de recuperação separadamente antes de propor produção.

## Cobertura e pendências

Unitários exercitam validação, isolamento de ambiente, token/proprietário, permissões de arquivo, cifra, adulteração e restauração cruzada sintética em memória. Não são ensaio real de pg_dump/pg_restore, nem prova de recuperação operacional. Nenhum comando de banco foi executado nesta entrega. Ensaiar os binários e FKs reais exige slot DB combinado com o coordenador.

Para produção ainda faltam política aprovada, agendamento supervisionado, cofre e segregação de chaves, cópia externa cifrada, retenção/expiração, inventário de versões S3, restauração de objetos, recuperação de chaves clínicas históricas, alertas de atraso/falha e evidência de recuperação. Sem credenciais e ambiente final, nada disso foi configurado implicitamente.
