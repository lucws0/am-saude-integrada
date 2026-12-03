# Armazenamento e backup — decisões de 02/12/2026

## Revisão vigente — prioridade a custo zero

A pedido do operador, a proposta AWS abaixo foi retirada como padrão de execução.
Nenhum recurso AWS foi criado. Priorizar **Supabase Storage Free** para iniciar
anexos privados cifrados, mantendo Neon e Vercel. O plano inclui 1 GB de arquivos
por organização e pode pausar projetos com baixa atividade por 7 dias; não garante
capacidade para toda a retenção de backups nem disponibilidade de produção.
Fonte: https://supabase.com/pricing e
https://supabase.com/docs/guides/platform/free-project-pausing.

Cloudflare R2 é alternativa com franquia de 10 GB-mês, mas exige assinatura via
checkout e cobra excedentes; não tratar como serviço sem risco de cobrança.
Fontes: https://www.cloudflare.com/products/r2/ e
https://developers.cloudflare.com/r2/get-started/.

Ainda é necessário adaptar e testar o storage: o adapter atual exige verificações
AWS de ACL/política/bloqueio público. Não basta trocar endpoint nem remover essas
verificações sem controles equivalentes. Cofre, monitoramento e backup externo
sem custo permanecem a definir/validar; não presumir que os serviços AWS abaixo
continuam necessários ou que a franquia comporta as cópias. Não ativar plano pago.

## Histórico — proposta AWS substituída

## Escopo e situação

O operador delegou as escolhas técnicas. Este documento define os padrões de
produção; não comprova provisionamento. AWS ainda não está conectada. Nenhuma
conta paga, recurso externo, assinatura de alerta ou alteração de produção foi
criada nesta etapa. Neon e Vercel permanecem nos ambientes existentes.

## Padrões escolhidos

| Item                | Decisão                                                                               |
| ------------------- | ------------------------------------------------------------------------------------- |
| Provedor de objetos | AWS S3, região São Paulo (`sa-east-1`)                                                |
| Anexos              | Bucket privado exclusivo, versionamento, sem expiração automática                     |
| Backups             | Segundo bucket privado, separado dos anexos, versionado                               |
| Criptografia        | Cifra clínica existente mais SSE-KMS padrão dos buckets                               |
| Chaves              | Chaves KMS distintas para anexos e backups, rotação habilitada                        |
| Cofre               | AWS Secrets Manager para versões do chaveiro clínico e segredos operacionais          |
| Agendador           | GitHub Actions com OIDC para AWS, sem chave AWS permanente no workflow                |
| Frequência          | Diária às 02h de Maceió, cron UTC `0 5 * * *`                                         |
| Retenção de backups | Diários por 35 dias e cópia mensal por 12 meses                                       |
| Metas               | RPO 24h e RTO 8h, ainda dependentes de medição operacional                            |
| Alertas             | CloudWatch e SNS por e-mail ao responsável operacional da clínica                     |
| Orçamento           | Alerta inicial AWS Budgets em US$20/mês; não é teto de gastos nem estimativa da conta |

A região escolhida se aplica aos novos recursos AWS. O Neon atual está nos EUA;
esta decisão não migra o banco nem comprova residência integral dos dados no
Brasil. A localização e os contratos dos provedores devem constar do inventário
de tratamento de dados.

## Proteções e acessos

- Ativar os quatro controles Block Public Access, Object Ownership
  BucketOwnerEnforced e política que exija TLS nos dois buckets.
- Aplicação acessa somente objetos do bucket de anexos e as verificações de
  privacidade exigidas pelo adapter; nunca recebe acesso ao bucket de backups.
- Papel de backup lê origem e grava cópias; papel separado restaura. Não conceder
  exclusão de backups ao runtime. Restringir OIDC ao repositório e ambiente de
  produção específicos; não confiar em qualquer branch ou pull request.
- Preservar versões de chaves necessárias à leitura de registros históricos.
  Rotação não autoriza excluir chave anterior. O procedimento de recuperação do
  cofre deve ser testado sem depender exclusivamente da aplicação em produção.
- Versionamento não substitui backup. Copiar os anexos cifrados para o bucket de
  backup com manifesto de integridade, IDs/versionamento e referência ao snapshot
  do banco. Evitar exclusão física durante captura e validar consistência antes
  de declarar a execução bem-sucedida.
- Retenção operacional de cópias não determina a guarda legal de prontuários.
  Não aplicar expiração aos anexos clínicos sem o fluxo de descarte aprovado.
- Separar prefixos diários e mensais; configurar expiração de versões antigas e
  uploads incompletos para evitar retenção acidental ilimitada dos backups.

## Configuração da aplicação

Valores não secretos para provisionamento, ainda não aplicados:

```dotenv
S3_ENDPOINT=https://s3.sa-east-1.amazonaws.com
S3_REGION=sa-east-1
S3_FORCE_PATH_STYLE=false
S3_EMULADOR_LOCAL=false
```

Nome do bucket: `am-saude-integrada-anexos-prod-<id-conta-aws>`; backups:
`am-saude-integrada-backups-prod-<id-conta-aws>`. O sufixo será resolvido após
conectar a conta e verificar disponibilidade global do nome.

O adapter atual exige `S3_ACCESS_KEY_ID` e `S3_SECRET_ACCESS_KEY`; não suporta
credenciais temporárias com session token. Para ativação inicial, provisionar
identidade dedicada com permissões mínimas e guardar suas credenciais apenas
nas variáveis sensíveis da Vercel. Migração do runtime para identidade federada
exige adaptar e testar o adapter antes de remover essas credenciais. OIDC do
workflow não resolve automaticamente a autenticação do runtime.

`CLINICAL_KEYRING` precisa ser preservado e versionado no cofre, nunca recriado
sobre dados existentes. Não ler ou modificar `.env.local` nesta preparação.

## Execução e recuperação

1. Conectar AWS e identificar conta e responsável operacional. Preparar recursos
   e políticas versionados; conferir permissões e privacidade antes de uploads.
2. Instalar workflow com ferramentas PostgreSQL 18, exportação completa incluindo
   extensões, cifra autenticada antes do upload e manifesto sem dados clínicos.
   Segredos nunca entram nos logs, caches ou artifacts do GitHub.
3. Copiar banco e anexos, verificar integridade e registrar heartbeat somente
   após sucesso de todas as etapas. Remover temporários mesmo em falha.
4. Monitor independente do workflow detecta ausência de heartbeat; alertar falha
   imediatamente e atraso após 25h. A margem de alerta não altera o RPO de 24h;
   qualquer atraso além da meta deve ser registrado como violação. Agendamentos
   do GitHub podem atrasar e não constituem garantia de RPO.
5. Configurar destinatário e confirmação SNS com o responsável, sem envio nesta
   etapa. Ensaiar alertas de falha e ausência completa do agendador.
6. Restaurar mensalmente em ambiente isolado: banco, grants/runtime, objetos e
   chaves atuais/antigas; conferir leitura clínica sem expor conteúdo, medir
   RPO/RTO e registrar limpeza do ambiente. Nenhum teste sobrescreve produção.

## Critérios ainda abertos

- [ ] Conta AWS conectada e recursos provisionados com evidência de privacidade.
- [ ] Cofre e recuperação de versões antigas de chaves validados.
- [ ] Backup automático externo retido, incluindo objetos e manifesto consistente.
- [ ] Retenção aplicada e custos acompanhados com alerta confirmado.
- [ ] Notificações e detecção independente de execução ausente testadas.
- [ ] Recuperação integrada e metas RPO/RTO comprovadas.

As escolhas estão resolvidas. A ativação depende de acesso AWS, provisionamento e
validação; T-7.5 e T-7.7 continuam abertas.

## Referências

- [S3 Block Public Access](https://docs.aws.amazon.com/AmazonS3/latest/userguide/access-control-block-public-access.html).
- [OIDC GitHub Actions para AWS](https://docs.github.com/en/actions/how-tos/secure-your-work/security-harden-deployments/oidc-in-aws).
- Custos variáveis: [S3](https://aws.amazon.com/s3/pricing/),
  [KMS](https://aws.amazon.com/kms/pricing/) e
  [Secrets Manager](https://aws.amazon.com/secrets-manager/pricing/).
  Armazenamento, requisições, chaves, cofre, monitoramento e transferência podem
  gerar cobrança; não foi estimada mensalidade sem volume observado.
