# Entrega e produção (T-7.9)

**Atualizado em:** 02/12/2026.

## Atualização de 02/12

Senha de runtime rotacionada, variáveis de produção sincronizadas e redeploy
da mesma versão confirmado `READY`. Alias principal e smoke conferidos.
Ensaio de recuperação por LSN em branch descartável aprovado e destino removido.
Detalhes em `rotacao-runtime-2026-12-02.md` e `ensaio-neon-2026-12-02.md`.
Não encerra homologação, backup externo, chaves/objetos ou alertas.

## Status

**Reaberto para validação operacional em 01/12/2026.** O encerramento administrativo anterior foi preservado no histórico; não comprova execução dos itens abaixo. A aplicação está publicada na Vercel com smoke `GET /login` = 200.

## Pendências operacionais

- Aprovação humana para dados reais: não registrada nesta etapa.
- Validações profissionais clínicas, financeiras e legais com nomes/registros: não registradas nesta etapa.
- Verificação final completa de TLS/cofre/provedor/chaves/auditoria/jobs externos: não executada nesta etapa.
- Treinamento de responsáveis e plano de retorno/rollback isolado: não executados nesta etapa.
- Verificação de IAM/KMS/secret store/bucket e RLS: fora de escopo por decisão do operador em 23/11/2026; reavaliar antes de exposição/ampliação.
- Rotação da senha de runtime, atualização das variáveis e redeploy concluídos em 02/12. Teste negativo independente com a credencial antiga não concluído; consumidores locais/legados ainda exigem conferência.

## Evidência existente

- Vercel Production: alias `https://am-saude-integrada.vercel.app`, deploys **Ready** após `9a9ba60` e `0330ad5`; `GET /login` = **200** após rotação de `DATABASE_URL`/`DATABASE_URL_UNPOOLED`.
- Runtime de banco: role `am_app_runtime` com privilégios mínimos; migração T-4.6 aplicada no Neon; segredos de env atualizados no Vercel (valores nunca registrados em documento).
- T-7.3: produção foi anonimizada antes do uso como ambiente de teste; restauração isolada prévia registrada.
- T-7.4/T-4.6 têm conclusão registrada; T-7.5 a T-7.9 reabertas para evidência operacional.

## Checklist de prontidão (executar/evidenciar)

- [ ] Aprovação humana de produção registrada (operador/direção), com data e escopo.
- [ ] Validações profissionais clínicas (psicologia/CRP, fisioterapia/CREFITO), financeira/contábil e legal/privacidade registradas com responsáveis.
- [ ] TLS confirmado no ambiente final (certificado, domínio, renovação) — HTTPS/smoke observado, mas auditoria de configuração do provedor não registrada.
- [ ] Backup/restauração operacional executados e evidenciados conforme `docs/operacao/backup-restauracao.md`.
- [ ] Storage privado, IAM/KMS/secret store e rotação verificados no provedor.
- [ ] Chaves/keyrings (incluindo `MFA_KEYRING`) confirmados em ambiente, com versão/rotação e recuperação.
- [ ] Auditoria, jobs e alertas externos verificados ponta a ponta, não apenas avaliadores locais.
- [ ] Smoke com dados controlados executado após o último deploy relevante e anexado ao diário.
- [ ] Responsáveis treinados e plano de retorno/rollback disponível e ensaiado.

## Evidência a anexar

Data, aprovadores, build/commit, URL, resultados de smoke, responsáveis por área, plano de retorno e observações sem dados reais ou segredos.

## Limites conhecidos

- Ambiente de produção usado para testes por decisão do operador; isso não equivale a homologação nem à autorização de dados reais.
- Os pontos acima permanecem documentados em Pendências operacionais e devem ser reavaliados antes de exposição/ampliação.
