# Execução das pendências de produção

## Credencial de runtime exposta

Estado em 02/12: rotação e sincronização concluídas, redeploy `READY` e smoke
aprovado. Teste negativo independente com senha antiga não concluído; ver
`rotacao-runtime-2026-12-02.md`. Consumidores locais/legados não foram alterados.
O procedimento abaixo é a referência operacional, não uma nova ordem de execução.

1. Identificar consumidores da credencial: aplicação, pool e workers. Registrar
   apenas nomes, ambiente e versão; guardar segredos no cofre aprovado.
2. Preparar janela de manutenção e acesso administrativo independente. Gerar a
   nova credencial pelo provedor/cofre, sem logs ou terminal com eco de senha.
3. Rotacionar a credencial da role de runtime no banco; atualizar os segredos
   `DATABASE_URL` e `DATABASE_URL_UNPOOLED` dos consumidores no ambiente correto.
4. Recriar conexões/redeploy dos consumidores e encerrar conexões antigas segundo
   a janela definida. Manter privilégios mínimos, sem migrar runtime para owner.
5. Confirmar login, consulta autorizada e escrita fictícia controlada; confirmar
   também que uma nova conexão com a credencial anterior é recusada. HTTP 200 na
   tela de login, sozinho, não demonstra acesso funcional ao banco.
6. Se houver falha, corrigir a configuração com credencial nova e acesso
   administrativo independente. Não reativar a senha exposta como rollback.
7. Registrar horário, operador, identificador da versão no cofre, deploy e
   resultados sanitizados. Revogar cópias da credencial antiga no cofre.

## Alertas externos

Os scripts `scripts/operacao/alerta-backup.ts` e `supervisao-workers.ts` avaliam
evidência local; não enviam notificações. O operador deve configurar um agendador
independente e o destino operacional autorizado. Evidência ausente/vencida ou
processo que não executou deve alertar, não produzir falso estado saudável.

Validar separadamente: falha de backup, evidência vencida, worker parado, fila com
falhas e indisponibilidade. Registrar disparo e recebimento pelo responsável,
recuperação e escalonamento. Não incluir paciente, conteúdo clínico ou credencial
na mensagem. Nenhum destino externo foi configurado ou contatado nesta revisão.

## Rollback da aplicação

Em ambiente isolado, identificar artefato atual e anterior por hash, confirmar
compatibilidade do anterior com o esquema atual e testar os fluxos autorizados
após alternância. Preservar banco e migrations; não usar reset ou rollback
destrutivo. Se o artefato anterior for incompatível, a estratégia é correção
progressiva. Registrar janela, resultado e retorno ao artefato escolhido.

## Critério de fechamento

Atualizar cada checkbox somente com evidência da execução correspondente.
Procedimento escrito, teste com mock e encerramento administrativo não substituem
ensaio operacional, recebimento de alerta ou aprovação profissional.
