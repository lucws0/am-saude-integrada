# Integração de anexos com Supabase — 03/12/2026

## 03/12 — Configuração de produção preparada na Vercel

`STORAGE_PROVIDER`, `SUPABASE_URL`, `SUPABASE_STORAGE_BUCKET` e
`SUPABASE_STORAGE_SECRET_KEY` configuradas somente em production. Chave marcada
como sensitive; nenhum valor secreto registrado em documentos ou logs. Metadata
reconsultada após gravação. `.env.local`, preview e chaveiro clínico preservados.

Inventário somente leitura no Neon: zero `AnexoPrivado` e zero `DocumentoEmitido`
no instante da consulta. Repetir antes do deploy se houver novos registros; não
comprova ausência de objetos órfãos no provedor antigo. Evidências sanitizadas:
`.local/validacao/inventario-storage-20261203.json` e
`.local/validacao/configuracao-vercel-storage-20261203.json`.

Nenhum deploy executado: alias principal continua em
`dpl_6cYoGgWrS41cGzZuRESAaAb9adn6`. Variáveis preparadas não alteram o deployment
existente. Publicação está pendente para preservar a orientação de não atualizar
a prévia. Antes de afirmar anexos utilizáveis, validar worker/ClamAV e o fluxo
completo: existência da variável CLAMAV_SOCKET não comprova scanner em execução.

## Implementado no checkout

Adapter REST de servidor em `src/shared/storage/supabase.ts` e seleção explícita
em `provedor.ts`. Anexos, emissão/conferência de documentos e descarte usam a
mesma seleção. O padrão continua S3; provedor desconhecido falha, sem fallback.
Nenhuma alteração de esquema, dados clínicos, chaveiro ou deploy nesta etapa.

Configuração para a próxima publicação:

```dotenv
STORAGE_PROVIDER=supabase
SUPABASE_URL=https://svuxthbikwxokerrgcwz.supabase.co
SUPABASE_STORAGE_BUCKET=anexos
```

`SUPABASE_STORAGE_SECRET_KEY` deve ser provisionada como segredo de servidor no
ambiente da aplicação, sem prefixo NEXT_PUBLIC. A chave do monitor está no GitHub;
isso não configura automaticamente o runtime da Vercel. Não alterar o chaveiro
clínico existente nem copiar credenciais para `.env.local`.

## Contrato e segurança

- Bucket privado confirmado na criação do adapter e antes de cada operação.
- Apenas origem HTTPS hospedada em `*.supabase.co`, sem credenciais embutidas,
  portas, parâmetros ou redirecionamentos. Requisições sem cache e com timeout.
- Somente chaves `privado/<clinica>/<objeto>` no formato do contrato existente.
- Upload recebe envelope já cifrado pela aplicação, sem sobrescrita automática.
- Download autenticado, sem URL pública ou assinada, com leitura limitada em
  streaming, inclusive se o servidor omitir o tamanho; cancela stream ao falhar.
- Falhas externas retornam erro opaco, sem corpo do provedor ou credenciais.
- Exclusão usa lista exata de chaves; ausência do objeto é idempotente.

O limite do bucket foi ajustado de 10 para **15 MiB**, pois JSON/base64 do envelope
cifrado aumenta o tamanho. O limite do arquivo original permanece **10 MiB**.
A criptografia, autorização, auditoria e quarentena existentes não foram removidas.
Sem scanner configurado, anexos continuam bloqueados pelo fluxo existente.

## Evidências

Nove testes unitários focais aprovados, TypeScript (`tsc --noEmit`) e lint dos
arquivos alterados aprovados. Ensaio real com objeto sintético cifrado:
gravação, leitura íntegra, acesso público negado, remoção repetida e ausência após
limpeza aprovados. Nenhum paciente foi criado nem arquivo clínico utilizado.
Script local de ensaio em `.local/smoke-storage-supabase.ts`; credencial obtida
pelo CLI em memória, nunca impressa ou persistida no script.

## Pendências

- Segredo provisionado na configuração de production em 03/12; publicar quando
  a atualização da prévia for retomada. O código novo ainda não está em produção.
- Antes de mudar o provedor em ambiente com anexos, inventariar e migrar objetos
  com integridade verificada: trocar a variável não migra arquivos antigos.
- Validar fluxo completo com banco, permissões e scanner no ambiente publicado.
- Backup externo, restauração integrada e notificação externa de falhas seguem
  pendentes. Este adapter não implementa versionamento nem retenção de backups.
