# Execução do worker de anexos

## Comando implementado em 03/12/2026

`npm run worker:anexos` executa um lote e termina. O comando usa a condição
`react-server` para dependências internas protegidas com `server-only`. Não inicia
a interface, não carrega `.env.local` e não deve ser chamado por uma rota HTTP.

Antes de abrir o banco ou retirar qualquer arquivo da fila, valida configuração
opt-in e testa o ClamAV com um conteúdo limpo e o padrão inofensivo EICAR. Ambos
precisam produzir o resultado esperado. O teste acontece somente em memória e
no socket Unix local; não envia EICAR ao Supabase. Os buffers são apagados depois.

Depois carrega o chaveiro, verifica storage privado e usa o fluxo existente de
leases, permissões e quarentena. Não altera critérios para liberar arquivos.
SIGTERM/SIGINT interrompem novas retiradas após a operação corrente; a conexão
é fechada ao terminar. Logs contêm contagens e estado, nunca IDs clínicos,
arquivos, chaves ou erros crus do provedor. Retorno 1 indica falha/interrupção,
inclusive quando algum arquivo do lote ficou em retry ou erro. Retorno 0 não
comprova fila completamente vazia: o lote é limitado a 20.

## Configuração do host do worker

Usar Linux persistente com Node 24, dependências instaladas e cliente Prisma
gerado. ClamAV/clamd deve estar instalado com assinaturas atualizadas, socket
Unix restrito ao usuário do worker e `StreamMaxLength` de pelo menos 10 MiB.
O preflight não comprova atualização de todas as assinaturas: monitorar também
freshclam, versão do engine e atualização das bases.

Fornecer variáveis por cofre/arquivo protegido do serviço, sem commits:

- `ANEXOS_WORKER_HABILITADO=true`.
- `ANEXOS_WORKER_CLINICA_ID` e `ANEXOS_WORKER_USUARIO_ID`: identidade operacional
  válida da clínica com perfil admin, verificada novamente pelo serviço existente.
  Não criar nem usar automaticamente a identidade de qualquer administrador.
- `ANEXOS_WORKER_LOTE`: de 1 a 20, padrão 20.
- `CLAMAV_SOCKET`: caminho absoluto do socket local de clamd.
- `DATABASE_URL`: papel de runtime, nunca owner.
- `CLINICAL_KEYRING`: mesmas versões de chaves necessárias aos anexos existentes.
- `STORAGE_PROVIDER=supabase`, `SUPABASE_URL`, `SUPABASE_STORAGE_BUCKET` e
  `SUPABASE_STORAGE_SECRET_KEY` conforme a integração documentada.

Agendar ciclos sem sobreposição, inicialmente uma vez por minuto após terminar
o anterior, por serviço/timer do host. A variável histórica
`ANEXOS_WORKER_INTERVALO_SEGUNDOS` não agenda este CLI de ciclo único.
Não executar dados clínicos em runners públicos compartilhados como alternativa
improvisada ao host. A Vercel configurada com caminho de socket não cria clamd.

## Validação e pendências

Quatro testes focais do preflight aprovados: scanner correto, sempre limpo,
sempre infectado e exceção opaca com limpeza. TypeScript e lint aprovados.
CLI sem opt-in validado com saída 1 e erro opaco antes de conectar ao banco.

ClamAV não encontrado nesta máquina. Não foi instalado serviço, iniciado worker
em produção, liberado anexo nem atualizado deploy. Faltam host operacional,
identidade/segredos, execução real com scanner e ensaio de quarentena/liberação,
além de supervisão externa de ausência de execução. Código pronto não significa
worker instalado.
