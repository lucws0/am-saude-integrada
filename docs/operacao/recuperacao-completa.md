# Ensaio do conjunto banco, objetos privados e chaveiro

Extensão do [ensaio existente](backup-restore-ensaio.md) e do [runbook de chaves](workers-chaves-e-mfa.md). Implementação restrita a fixtures sintéticas: não constitui recuperação de produção, homologação externa ou política RPO aprovada. Nenhuma prévia, serviço contínuo ou configuração final é alterada.

## Execução isolada

Com Node/tsx do projeto no PATH, sem carregar arquivo de ambiente:

```sh
node --import tsx scripts/operacao/recuperacao-completa.ts --memoria-sintetica
node node_modules/vitest/vitest.mjs run --project unit tests/unit/recuperacao-completa.test.ts
```

O comando gera chave descartável e fixture em memória, copia um marcador de banco simulado, restaura objetos em mapa privado e confere novamente cifra e conteúdo. Não lê env, dumps ou arquivos de configuração, não inicia PostgreSQL e não contata S3. Não há credenciais requeridas. O CLI não aceita caminhos ou modo de banco real.

## Contrato de integração

`recuperarCompleto(entrada, adapters)` retorna relatório sanitizado. `manifestoSchema` valida formato 1, ambiente de ensaio, dados sintéticos, UUID do conjunto, versão/hash SHA-256 da cópia de banco e até 32 objetos únicos. Cada objeto contém ID/versão sintéticos, tamanho e hash dos bytes cifrados, contexto AAD e ID/versão da chave histórica. Campos extras são recusados. IDs e referências de versões não contêm material de chave; mesmo esses metadados ficam fora do relatório. Guardar eventual manifesto como evidência privada: contextos e identificadores operacionais não são logs públicos.

Adapters são fronteira confiável, fornecidos pelo coordenador em ambiente isolado. Não são sandbox: não podem receber fontes reais nem registrar parâmetros, conteúdo, erros brutos ou segredos. Devem impor timeout, limite de bytes antes de alocar e acesso privado. A declaração `dados=sinteticos` não classifica dados automaticamente.

- Banco: `conferirCopia(ref)` vincula versão/hash à cópia selecionada; `restaurar(ref)` restaura somente o alvo sintético reservado; `conferirDestino()` verifica fixture esperada.
- Objetos: `lerCopia(ref)` e `lerDestino(ref)` retornam versão efetiva e bytes, sem fallback para versão mais recente; `restaurar(ref, bytes)` escreve no namespace privado e isolado. Versões do manifesto são identidades lógicas preservadas pelo adapter; se o destino atribuir outro version ID, manter mapeamento privado e conferir a versão efetiva. Não ecoar a versão solicitada sem verificá-la.
- Chaveiro: `recuperar({id, versao})` recupera versão histórica exata, retorna identidade efetiva e capacidade `abrirArquivo`, sem exportar chave. O exemplo usa `criarChaveiro` da cifra clínica existente. Cada referência deve abrir a fixture literal `FIXTURE` com AAD correspondente; hash válido sozinho não prova decifragem.

A sequência é manifesto → cópia de banco → recuperação de chaves e validação de todas as cópias de objetos → restore de banco → restore de objetos → conferência do banco e releitura de todos os objetos no destino. Antes da primeira escrita, todas as cópias de objetos já passaram por tamanho/hash, versão, autenticação GCM e conteúdo sintético esperado. O snapshot do manifesto evita mudanças do chamador durante awaits. O ensaio não copia artefatos de backup atuais nem implementa outra rotina de backup.

## Slot futuro DB para main

`criarAdapterBancoExistente` é uma factory opcional, sem execução no CLI. Recebe `destinoConfig`, `copia` e `conferirCopia`. Importa sob demanda o `restore` existente, preservando suas barreiras de propriedade, opt-in, loopback, banco vazio, cifra e transação; depois usa `conferirFixture` do ensaio existente. Não provisiona, apaga, migra ou gera backup de banco.

Antes de chamar a factory, main deve reservar slot exclusivo e preparar origem/destino novos conforme o runbook existente, com a fixture SQL já prevista. Deve vincular o manifesto à cópia cifrada produzida pelo backup atual, implementar conferência de versão/hash dessa cópia (não de plaintext) e garantir que ela não seja substituída entre conferência e restore. A factory repete a conferência imediatamente antes do restore, mas não elimina TOCTOU de um caminho mutável; proteger diretório/cópia e excluir escritores concorrentes é requisito do adapter. Não foi executado nenhum slot DB nesta entrega.

## Relatório e limites

O relatório contém apenas escopo literal, sucesso, nomes fixos de etapas, durações em milissegundos e RTO observado do processo. Usa relógio monotônico. Falha interrompe as etapas seguintes, marca a etapa e deixa RTO nulo; mensagens/cause dos adapters são descartadas. Não há callback de log. RTO mede esta execução, sem promessa de meta operacional ou RPO; não mede idade de backup nem perda potencial de dados.

Fail-closed não significa rollback global: se banco ou alguns objetos já foram restaurados, podem permanecer no alvo isolado após falha. Não liberar o alvo à aplicação; preservar evidência sanitizada, revisar o ponto de falha e preparar novo destino vazio. O restore existente recusa reaplicar sobre banco não vazio. Cleanup fica com o coordenador e não é automatizado.

Cobertura focal: sucesso, versão de objeto/chave ausente, chave ausente/incorreta, corrupção de cópia/destino, objeto ausente, falhas de etapas e ausência de credenciais/erros sensíveis nos relatórios e logs. O banco em memória é marcador, não PostgreSQL; objetos são envelopes clínicos sintéticos, não inventário S3 real. Não verifica autorizações da aplicação, quarentena, FKs gerais, cofre real, IAM, retenção ou consistência temporal entre snapshots. O conjunto coerente e sua cadeia de custódia devem ser assegurados pelo coordenador antes de adaptar fontes externas. Manifesto/hash não substitui assinatura ou autenticidade da origem.
