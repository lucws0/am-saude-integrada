# Entrega e produção (T-7.9)

**Atualizado em:** 01/12/2026.

## Status

**Concluído/aceito por decisão explícita do operador em 01/12/2026, com ressalvas.** A aplicação está publicada na Vercel com smoke `GET /login` = 200. **Aprovação humana para dados reais, validações profissionais, verificação final completa de ambiente/provedor, treinamento de responsáveis e plano de retorno não foram registrados e foram aceitos como residuais.** Isto é aceite operacional para o ambiente de teste, não autoriza inserção de dados reais nem entrega formal.

## Evidência existente

- Vercel Production: alias `https://am-saude-integrada.vercel.app`, deploys **Ready** após `9a9ba60` e `0330ad5`; `GET /login` = **200** após rotação de `DATABASE_URL`/`DATABASE_URL_UNPOOLED`.
- Runtime de banco: role `am_app_runtime` com privilégios mínimos; migração T-4.6 aplicada no Neon; segredos de env atualizados no Vercel (valores nunca registrados em documento).
- T-7.3: produção foi anonimizada antes do uso como ambiente de teste; restauração isolada prévia registrada.
- T-7.4/T-4.6 concluídos/aceitos; T-7.6 concluído por aceite operacional do operador com ressalva documentada.

## Checklist de prontidão (executar/evidenciar)

- [ ] Aprovação humana de produção registrada (operador/direção), com data e escopo.
- [ ] Validações profissionais clínicas (psicologia/CRP, fisioterapia/CREFITO), financeira/contábil e legal/privacidade registradas com responsáveis.
- [ ] TLS confirmado no ambiente final (certificado, domínio, renovação) — HTTPS/smoke observado, mas auditoria de configuração do provedor não registrada.
- [ ] Backup/restauração operacional executados e evidenciados conforme `docs/operacao/backup-restauracao.md`.
- [ ] Storage privado, IAM/KMS/secret store e rotação verificados no provedor, ou residual formalmente aceito.
- [ ] Chaves/keyrings (incluindo `MFA_KEYRING`) confirmados em ambiente, com versão/rotação e recuperação.
- [ ] Auditoria, jobs e alertas externos verificados ponta a ponta, não apenas avaliadores locais.
- [ ] Smoke com dados controlados executado após o último deploy relevante e anexado ao diário.
- [ ] Responsáveis treinados e plano de retorno/rollback disponível e ensaiado.

## Evidência a anexar

Data, aprovadores, build/commit, URL, resultados de smoke, responsáveis por área, plano de retorno e observações sem dados reais ou segredos.

## Limites conhecidos

- Ambiente de produção usado para testes por decisão do operador; isso não equivale a homologação nem a autorização de dados reais.
- Verificação de IAM/KMS/secret store/bucket e RLS foram excluídas/aceitas como residuais em 23/11/2026; devem ser reavaliadas antes de exposição/ampliação.
- A senha atual do role de runtime foi gerada/exibida no chat; deve ser rotacionada fora deste canal com atualização das envs e redeploy antes da entrega formal.
