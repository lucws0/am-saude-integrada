# Backup, rotação e restauração (T-7.5)

> Revisão de 02/12: proposta AWS substituída por prioridade a custo zero.
> Supabase Storage Free escolhido para começar; integração e backup externo
> ainda pendentes. Ver `docs/operacao/arquitetura-backup-storage.md`.

**Atualizado em:** 02/12/2026.

## Avanço de 02/12

Ensaio adicional de `pg_dump` completo, cifra autenticada e `pg_restore` aprovado:
131 tabelas/7 contagens iguais, 6min52s. Cópia adulterada recusada. Branch e arquivo
temporários removidos; chave descartada. Não deixa backup retido ou agendamento.
Ver `ensaio-dump-cifrado-2026-12-02.md`. Cofre/objetos, roles/grants e retenção
continuam pendentes de ativação. Destino e políticas definidos em
`arquitetura-backup-storage.md`: AWS S3 São Paulo, backup diário às 02h de Maceió,
retenção diária de 35 dias e mensal de 12 meses. Conta AWS ainda não conectada.

Recuperação por LSN em branch Neon descartável aprovada: estrutura de 131 tabelas,
7 contagens e escrita sintética com rollback; duração de 9,4s. Branch removida e
remoção conferida. Histórico do provedor: 6 horas. Detalhes e limites em
`ensaio-neon-2026-12-02.md`. Não encerra backup externo, objetos/chaves ou RPO/RTO.

## Status

**Reaberto para validação operacional em 01/12/2026.** O encerramento administrativo anterior foi preservado no histórico; não comprova execução dos itens abaixo. As metas iniciais RPO 24 h e RTO 8 h foram confirmadas pelo operador em 16/11/2026. Há evidência técnica de restauração lógica isolada feita em T-7.3.

## Pendências operacionais

- Execução de backup automatizado em produção: não executada nesta etapa.
- Cofre e verificação de IAM/KMS/secret store/bucket no provedor: fora de escopo por decisão do operador em 23/11/2026.
- Medição de RPO/RTO reais e recuperação periódica: não executadas nesta etapa.

## Evidência existente

- T-7.3: anonimização de produção (transação `10241`) e restauração lógica em destino separado via `pg_dump`/`pg_restore` PostgreSQL 18.7; evidência registrada em `/tmp/opencode/qa/prod-restore-evidencia.json` naquele ensaio.
- Rotação de chaves preserva leitura de versões antigas conforme desenho/codebase; o procedimento de incidente/revogação não destrói chaves necessárias à guarda (registro prévio no `task.md`).

## Plano de ensaio operacional (executar e evidenciar)

- [x] Definir periodicidade e retenção: política documentada em `arquitetura-backup-storage.md`.
- [ ] Ativar a política e comprovar RPO 24 h para banco e objetos.
- [ ] Registrar localização do cofre, segregação de chaves e permissões mínimas de leitura/restauração.
- [ ] Executar restauração isolada em ambiente descartável a partir de backup recente de produção, sem dados reais expostos.
- [ ] Decifrar registros e anexos com versões de chave atuais e antigas; validar integridade/contagem.
- [ ] Medir tempo real de restauração e comparar com RTO 8 h; registrar início/fim, ambiente e operador.
- [ ] Simular revogação/incidente de chave e confirmar que chaves necessárias à guarda não são destruídas.
- [ ] Registrar falha de backup no avaliador local (`avaliarAlertaBackup`) e encaminhar ao canal operacional.

## Evidência a anexar

Para cada item: data, ambiente/build, comandos/IDs sem segredos, duração, resultado (`passa`/`falha`), operador e observações. Não registrar conteúdo clínico, senhas, tokens ou chaves.

## Limites conhecidos

- Restauração lógica prévia não prova automação, retenção, cofre ou capacidade de recuperar dentro do RTO.
- RPO/RTO são metas confirmadas, não medições de capacidade.
- A ausência de evidência de cofre/provedor está registrada em Pendências operacionais.
