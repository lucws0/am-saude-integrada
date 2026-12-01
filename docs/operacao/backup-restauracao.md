# Backup, rotação e restauração (T-7.5)

**Atualizado em:** 01/12/2026.

## Status

**Concluído/aceito por decisão explícita do operador em 01/12/2026, com ressalvas.** As metas iniciais RPO 24 h e RTO 8 h foram confirmadas pelo operador em 16/11/2026. Há evidência técnica de restauração lógica isolada feita em T-7.3. **Execução de backup automatizado em produção, cofre, medição de RPO/RTO e recuperação periódica não foram executadas nesta etapa e foram aceitas como residuais pelo operador.** Isto é aceite operacional, não evidência de capacidade.

## Evidência existente

- T-7.3: anonimização de produção (transação `10241`) e restauração lógica em destino separado via `pg_dump`/`pg_restore` PostgreSQL 18.7; evidência registrada em `/tmp/opencode/qa/prod-restore-evidencia.json` naquele ensaio.
- Rotação de chaves preserva leitura de versões antigas conforme desenho/codebase; o procedimento de incidente/revogação não destrói chaves necessárias à guarda (registro prévio no `task.md`).
- Nenhum cofre/secret store externo foi auditado nesta etapa; verificação IAM/KMS/secret store/bucket no provedor foi aceita/excluída do escopo atual pelo operador em 23/11/2026.

## Plano de ensaio operacional (executar e evidenciar)

- [ ] Definir periodicidade real do backup cifrado do banco e objetos, com retenção compatível com RPO 24 h.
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
- A ausência de evidência de cofre/provedor permanece residual aceito/excluído por decisão do operador.
