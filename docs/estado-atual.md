# Estado atual — 01/12/2026

Este resumo prevalece sobre notas históricas do `task.md`. Encerramentos por
decisão administrativa não comprovam execução técnica ou validação profissional.

## Situação verificada no checkout

- A publicação reduzida (`66a7754`) deixou de incluir ferramentas e testes citados
  no planejamento. Nesta revisão foram recuperados scripts de ensaio de backup,
  restore, inventário e supervisão, seus testes focais e configurações de qualidade
  a partir de `cf5b8a9`. Isso não ativa serviços nem altera produção.
- T-7.3 tem conclusão registrada no plano. Não foi repetido seu ensaio de produção.
- T-7.5 a T-7.9 reabertas para os critérios ainda sem evidência operacional.
- Produção na Vercel possui evidência histórica de deploy/smoke, não revalidada
  nesta revisão. Versão publicada e serviços ativos não são inferidos do checkout.
- Regressão completa permanece adiada; nenhuma conferência usa imagens.

## Pendências em ordem

1. Rotacionar a credencial de runtime citada como exposta, sincronizar conexões
   e comprovar revogação da anterior. Não inserir segredos no chat ou no Git.
2. Comprovar backup automático, restauração banco/objetos/chaves, retenção e
   RPO/RTO no ambiente escolhido. Ferramentas recuperadas são para ensaio sintético.
3. Instalar alertas externos e medir 20 usuários concorrentes em ambiente isolado.
4. Recuperar/adaptar a suíte E2E ausente e realizar validação assistiva humana;
   executar regressão completa quando retomada pelo usuário.
5. Ensaiar rollback, confirmar jobs/storage/cofre e registrar responsáveis,
   homologações profissionais e treinamento.

## Limitações desta sessão

Não há ferramenta conectada para Vercel/Neon nem credenciais desses provedores
no processo. `.env.local` não foi lido. Rotação de segredo, instalação externa,
ativação de workers e verificações do provedor não foram executadas.
Validação profissional e treinamento exigem participação dos responsáveis.

## Verificação

`npm run test:unit` executa somente a suíte recuperada neste checkout, não os
milhares de cenários históricos. `npm run check` verifica lint, tipos e formato.
Resultados atuais e limitações em `docs/homologacao/diario.md`.

Rodada focal desta revisão: **83/83 testes**, incluindo preferência do menu com
armazenamento bloqueado. Correções adicionais: consulta da navegação movida para
infraestrutura, importação sem uso removida e formatação regularizada. Node local
26.8.1; runtime declarado da aplicação 24.x, ainda requer conferência nesse runtime.
Procedimento para as dependências externas em `docs/operacao/pendencias-producao.md`.

`npm run check` final aprovado, saída 0 (lint, tipos e formato), registrado no
diário e em `.local/validacao/check-20261201.log`. Sem deploy ou push nesta revisão.
