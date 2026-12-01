# Supervisão local de workers — modelos não instalados

Entrega inclui validador, adapter de evidência de anexos e modelos não instalados. Nenhum executor, timer, serviço, provedor ou alerta foi ativado. A recuperação física de 87 tabelas e o arquivo cifrado sintético já validados por main não foram repetidos. Storage vazio da cópia não demonstra recuperação de anexos reais.

## Contratos e aceite

`src/shared/operacao/supervisao-workers/index.ts` reutiliza `configuracaoWorkerMensal`, `configuracaoWorkerConclusoes` e `configuracaoWorkerAnexos`, sem DB. Exige `SUPERVISAO_WORKERS_HABILITADA=true`, opt-in do executor, UUIDs de clínica/ator e `SUPERVISAO_PROCESSAMENTO_SEGUNDOS` inteiro entre 1 e 3600, sem default. Os demais limites/defaults continuam nos contratos existentes. Não autoriza usuário: permissão efetiva continua no executor. Não habilita emissão avulsa nem muda política de mensalidades.

Entrada JSON estrita: `{ "worker": "mensalidades", "evidencia": null }` representa ausência. Para evidência presente, usar objeto com exatamente `worker`, `clinicaId`, `atorId`, `heartbeat` (ISO UTC), `falhas`, `retries`, `pendentes`, `leasesExpirados`, `ultimaSaida`. Contadores são inteiros não negativos seguros; saída é 0, 1 ou 2. Identidades devem corresponder à configuração; worker divergente e heartbeat futuro falham fechados. Não incluir URLs, segredos, conteúdo clínico ou mensagens de erro. Entradas com campos extras são recusadas.

- `saudavel`: heartbeat com idade até dois intervalos configurados mais margem de processamento, contadores zerados, saída 0.
- `ausente`: nenhuma evidência, entrada/configuração inválida ou escopo divergente. Ausência não equivale a processo parado comprovado.
- `atrasado`: heartbeat mais antigo que o limite ou falhas, retries, pendências, leases expirados ou saída 1/2. Pendências incluem as conclusões ainda sem resolução; não são sucesso silencioso.

Saída do validador: 0 saudável; 1 configuração/evidência inválida; 2 condição operacional pendente/ausente/atrasada. Relatório contém apenas worker fixo, status, código fechado e saída. Não contém IDs, datas, URLs, paths nem erros brutos. A evidência é privada, mesmo que o relatório seja sanitizado.

## Produção de evidências

Os resumos atuais de mensalidades/conclusões oferecem instante e contagens, mas não são este arquivo de evidência. Adapter do coordenador deve vincular o resumo ao processo/escopo autorizado, captar saída global, agregar retries persistidos de forma restrita e produzir snapshot atômico por rename em diretório privado. Nunca converter ausência de contadores em zero, atualizar heartbeat por timer sem observar ciclo real, reaproveitar heartbeat antigo como novo ou copiar logs brutos. Snapshot atual não mede tendência de backlog; estagnação exige observações anteriores no adapter. Não há escrita de evidência automática nesta entrega.

Anexos está integrado ao validador por `src/shared/operacao/supervisao-workers/anexos.ts` e `src/workers/anexos-supervisionados.ts`. O CLI de anexos só liga o adapter quando `SUPERVISAO_WORKERS_HABILITADA=true`; ausência ou `false` mantém a publicação desabilitada. Valor diferente falha fechado. Exige também configuração válida do executor, margem e `SUPERVISAO_ANEXOS_EVIDENCIA_ARQUIVO` absoluto/normalizado, sem default. O CLI de supervisão permanece sem DB e sem credenciais de storage/cofre.

Ao concluir um ciclo real, o worker coleta em transação agregados de `AnexoPrivado` **somente da clínica**, revalidando admin ativo pelo carregador de identidade existente. `pendentes` inclui recebendo/quarentena/varrendo (inclusive backoff); `retries` inclui quarentena/varrendo com tentativas > 0; `falhas` inclui erro/rejeitado; `leasesExpirados` inclui varrendo com lease vencida ou ausente. Ausência de linhas gera zeros pelo agregado SQL, não por fallback de métricas ausentes. Contagem inválida/ausente falha fechada.

O adapter combina ciclo e fila pelo maior contador correspondente, sem somá-los e duplicar a mesma ocorrência; rejeições do ciclo entram em falhas. Preserva `instante` do ciclo como heartbeat, sem renová-lo por coleta/gravação. Não publica ciclo que falhou globalmente. Coleta/autorização/gravação que falha encerra o executor com saída 1 antes de novo ciclo. Último arquivo válido permanece e passa a atrasado pelo relógio; monitor de processo deve detectar saída global imediatamente. A evidência registra a saída equivalente do ciclo (0/2), não prevê uma falha global posterior.

O gravador requer diretório existente, absoluto, sem symlinks, pertencente ao UID efetivo do processo e sem permissões para grupo/outros (provisionar 0700). Exige arquivo final regular privado do mesmo dono, ou ausente. Escreve temporário exclusivo 0600 no mesmo diretório, sincroniza, substitui por rename e sincroniza o diretório. Não cria diretórios ou altera permissões. Recusa arquivo final symlink ou permissivo. Falhas descartam erro bruto e limpam temporário quando possível. Se fsync do diretório falhar depois do rename, o arquivo novo pode já estar visível, mas o processo ainda falha; não há promessa de rollback. Um único produtor por destino e diretório confiável são requisitos: não é lock distribuído nem defesa contra outro processo do mesmo UID. O arquivo privado inclui UUIDs operacionais; somente o relatório sanitizado deve sair desse contexto.

Erros/rejeitados históricos continuam sinalizados enquanto existirem na fila; não são apagados ou reclassificados pelo monitor. Snapshot não mede tendência de backlog, disponibilidade de scanner ocioso ou saúde de cofre/storage em tempo real. Quarentena não é liberada pela supervisão. Reutiliza chaveiro, storage privado e scanner existentes no executor; nenhum teste/alerta externo é disparado pelo validador. A versão do processo e as dependências devem ser homologadas pelo deploy. Mensalidades mantém backoff existente; conclusões mantém política existente.

## CLI e modelos

Sem carregar dotenv, com ambiente privado previamente injetado e Node 24.22.1 no PATH:

```sh
node --import tsx scripts/operacao/supervisao-workers.ts --validar /caminho/privado/evidencia.json
node node_modules/vitest/vitest.mjs run --project unit tests/unit/supervisao-workers.test.ts
```

CLI não lê banco nem rede. Recusa argumentos incorretos, symlink final, arquivo não regular e JSON acima de 16 KiB. Não seleciona arquivo de ambiente automaticamente. O produtor e o diretório pai são fronteira confiável: exigir proprietário adequado, permissões privadas e rename atômico; o parser não autentica origem ou assinatura da evidência.

Em `infra/operacao/supervisao-workers/`, há `.service.example`, `.timer.example` e `.env.example` para cada worker. Todos os ambientes vêm desabilitados e incompletos. Para revisão futura, os nomes das unidades correspondem a `am-supervisao-{worker}.service`/`.timer`. Ausência do EnvironmentFile obrigatório ou de evidência não gera saúde por fallback. Usuário dedicado precisa somente ler código, configuração e evidência e escrever no RuntimeDirectory do lock. Não fornecer DATABASE_URL, credenciais S3 ou chaveiro ao validador.

Modelos usam UMask 0077, capacidades vazias, filesystem protegido, rede bloqueada, timeout e flock não bloqueante. Uma unidade fixa por worker e lock exclusivo impedem sobreposição dos validadores nesse host; isso não é lock distribuído dos executores. Um ambiente/clínica por conjunto desses nomes/caminhos. Não compartilhar locks entre instalações de identidades diferentes. Timer roda após término anterior. Reinício de falhas inesperadas limitado a três partidas/600 segundos; saídas 1/2 (e 75 de lock ocupado) não reiniciam imediatamente. Próxima conferência fica a cargo do timer. Nenhum código 2 é convertido em sucesso. Revisar caminhos, conta, permissões e diretórios com deploy antes de qualquer instalação. Modelos não passaram por execução systemd.

Não há envio no CLI. `encaminharAlerta` exige adapter explícito, recebe somente relatório validado/reconstruído, ignora saudável e retorna false sem expor erro se entrega falhar. Nenhum adapter de envio de alerta foi implementado. Adapter futuro deve impor timeout, política de deduplicação e canal aprovado; o contrato não oferece sandbox de rede.

## Verificação e freeze de esquema

Unitários focais: três contratos de worker, opt-in/escopo, ausência/atraso, heartbeat preservado, contadores persistidos, falhas sanitizadas, escrita privada/atômica, rejeição de symlinks/permissões e adapter explícito de alerta. PostgreSQL: suíte focal de anexos em cluster efêmero exclusivo do setup existente, sem URL administrativa externa nem fallback de DATABASE_URL. Aplicadas apenas migrations existentes ao banco descartável; nenhum arquivo de schema/migration alterado. O setup remove o banco após conferir propriedade e encerra/remove seu cluster. Casos adicionais verificam recusa de escopo inexistente antes de tocar a fila, coleta agregada restrita, revogação, arquivo → validador e preservação de evidência antiga após falha. O schema impõe clínica única por banco; não foi relaxado para criar duas clínicas. Parametrização de clínica nas consultas também é verificada nos unitários.

```sh
node node_modules/vitest/vitest.mjs run --project unit tests/unit/supervisao-workers.test.ts tests/unit/supervisao-workers-anexos.test.ts tests/unit/worker-anexos.test.ts
env -u DATABASE_URL -u AM_TEST_DATABASE_ADMIN_URL -u CLINICAL_KEYRING node node_modules/vitest/vitest.mjs run --project integration tests/integration/anexos.test.ts
```

Usar Node 24.22.1 autorizado no PATH. Suíte PostgreSQL usa apenas infraestrutura sintética local (emulador privado S3 e scanner Unix de teste); não prova IAM, cofre, ClamAV real, retenção, recuperação de anexos ou disponibilidade de produção. Nenhum serviço/timer systemd ou alerta foi instalado/ativado. Exemplos de infra continuam desabilitados/incompletos e exigem adaptação de deploy: diretório privado comum ao produtor/consumidor sob custódia e permissões compatíveis; não tornar o arquivo público para facilitar leitura por outro UID.

**Freeze de schema/DDL do repositório mantido:** sem alteração de `prisma/schema.prisma`, migrations ou `task.md`; sem DB persistente, build/tsc/testes globais, commits/push, leitura de env privado ou acesso à prévia. Há consulta agregada nova restrita à clínica e testes PostgreSQL descartáveis autorizados. Recuperação já validada não foi repetida. Main integra código e deployment futuro.

## Resultado desta integração

Verificação concluída: **37 unitários focais** nos três arquivos indicados e **16 testes PostgreSQL** em `tests/integration/anexos.test.ts`, com remoção do banco confirmada pelo setup. ESLint (`--max-warnings=0`) e Prettier (`--check`) passaram nos arquivos desta integração.

Arquivos de implementação: `src/shared/operacao/supervisao-workers/{index,anexos}.ts`, `src/workers/{anexos,anexos-supervisionados}.ts` e `scripts/varrer-anexos.ts`. Testes próprios: `tests/unit/supervisao-workers-anexos.test.ts`, ajuste de descrição em `tests/unit/supervisao-workers.test.ts` e casos adicionais em `tests/integration/anexos.test.ts`. Documentação: este runbook e `worker-anexos.md`. Modelos de infraestrutura não foram alterados. Main deve provisionar diretório privado e alinhar UID/caminhos do produtor e leitor antes de qualquer ativação.
