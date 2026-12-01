# Homologação e release (T-7.8)

**Atualizado em:** 01/12/2026.

## Status

**Reaberto para validação operacional em 01/12/2026.** O encerramento administrativo anterior foi preservado no histórico; não comprova execução dos itens abaixo. Gates estáticos e deploy em produção foram executados.

## Pendências operacionais

- Nomes/registros de responsáveis clínicos, financeiros, legais e técnicos: não preenchidos nesta etapa.
- Ensaio de rollback da aplicação em ambiente isolado: não executado nesta etapa.
- Homologação formal com dados controlados e aprovações profissionais: não executada nesta etapa.

## Evidência existente

- Gate estático `tests/unit/release-deploy.test.ts` 3/3: build/start/CI/scripts não executam seed, `db push` ou reset em produção.
- Gate de migrations 2/2 no CI (`tests/unit/release-migrations.test.ts`); smoke de produção e build no CI verificados estaticamente.
- Next.js 16.4.6: `next --version`, `npm run check` e `npm run build` aprovados após correção de advisory (registro prévio).
- Produção (Vercel) recebeu commits `9a9ba60` e `0330ad5`; deploys **Ready**, alias `https://am-saude-integrada.vercel.app`; smoke `GET /login` = **200** após atualização de `DATABASE_URL`/`DATABASE_URL_UNPOOLED`.
- Migration `20261115000100_auditoria_negativa_clinica` aplicada em produção com DDL executado como owner no Neon; `_prisma_migrations` marcada como aplicada; constraints/índice verificados via consulta de catálogo.
- Rollback destrutivo de banco não executado, conforme política; rollback da aplicação em ambiente isolado não ensaiado.

## Matriz de responsáveis/pendências (preencher pela direção)

| Área                   | Responsável       | Registro/profissional          | Pendência explícita                                             | Status   |
| ---------------------- | ----------------- | ------------------------------ | --------------------------------------------------------------- | -------- |
| Clínica — psicologia   | **não informado** | CRP a validar                  | validar registro documental, notas privadas e documentos        | pendente |
| Clínica — fisioterapia | **não informado** | CREFITO a validar              | validar registro, custódia e descarte                           | pendente |
| Financeira             | **não informado** | contador/responsável a validar | recibo ≠ nota fiscal; repasses e conciliação                    | pendente |
| Legal/privacidade      | **não informado** | DPO/jurídico a validar         | bases legais, titularidade, retenção e consentimentos           | pendente |
| Técnica                | **não informado** | operador/devops a validar      | backup/RTO, alertas externos, chaves/provedor, rollback isolado | pendente |

## Checklist de release formal

- [ ] Nomes e registros profissionais preenchidos na matriz acima.
- [ ] Ambiente isolado com dados fictícios publicado e smoke reproduzido nele.
- [ ] Rollback da aplicação ensaiado em ambiente isolado, sem reverter banco destrutivamente.
- [ ] Migrações aplicadas controladamente com registro de janela, responsável e plano de retorno.
- [ ] Artefato imutável identificado por commit/hash e vinculado ao deploy homologado.

## Evidência a anexar

Commit/hash, URL do ambiente, janela, responsáveis, resultados de smoke/rollback e observações sem dados reais.

## Limites conhecidos

- Deploy em produção aconteceu como ambiente de teste por decisão do operador; não substitui homologação formal nem aprovação de dados reais.
- Gates estáticos não provam execução de rollback nem conformidade normativa.
- Matriz acima está em branco por dependência externa da direção.
