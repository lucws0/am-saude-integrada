# Medição de carga e alertas operacionais (T-7.7)

**Atualizado em:** 01/12/2026.

## Status

**Reaberto para validação operacional em 01/12/2026.** O encerramento administrativo anterior foi preservado no histórico; não comprova execução dos itens abaixo. Alertas locais fail-closed e runbooks estão implementados/documentados.

## Pendências operacionais

- Medição representativa com 20 usuários concorrentes e 50 mil sessões: não executada nesta etapa.
- Alertas externos (falha de backup, worker parado, fila com falhas, indisponibilidade): não instalados nesta etapa.
- Ferramentas de ensaio, supervisão e procedimentos recuperados do histórico nesta revisão; instalação externa permanece pendente.

## Evidência existente

- Linha de base local: p95 **1351 ms**, 10 amostras, dashboard, 50.001 sessões sintéticas em banco efêmero (`tests/integration/carga-volume.test.ts`); sem concorrência de 20 usuários, portanto **não substitui a meta**.
- Alertas locais: avaliador de falha de backup (9/9 testes), supervisão de workers/fila e readiness com respostas opacas 401/403/503; opt-in e fail-closed (commit prévio `b0b429c`).
- Runbooks de incidente, revogação de acesso, indisponibilidade de chave e falha financeira referenciados no `task.md`.

## Plano de medição pendente

- [ ] Definir ambiente representativo (produção usada como teste por decisão do operador, ou homologação isolada) e registrar build/versão, hardware/limites, região e parâmetros.
- [ ] Carregar 50 mil sessões sintéticas no ambiente escolhido.
- [ ] Executar 20 usuários concorrentes nas operações comuns: login, listagem de pacientes, agenda, leitura de prontuário autorizado, recebimento e exportação.
- [ ] Coletar p95 por operação, taxa de erro, tempo de resposta de fila e uso de banco; anexar comando/configuração sem segredos.
- [ ] Comparar resultados com a linha de base local e registrar desvios/limites observados.
- [ ] Instalar/encaminhar alertas externos para falha de backup, worker parado, fila com falhas e indisponibilidade; testar disparo ponta a ponta.

## Evidência a anexar

Data, ambiente, versão/build, número de usuários, duração, operações medidas, p95, erros, configuração sanitizada e saída textual e operador. Nenhum dado clínico ou segredo.

## Limites conhecidos

- p95 local em banco efêmero não mede concorrência, latência de rede nem comportamento do provedor.
- Alertas locais fail-closed não equivalem a notificação externa recebida por responsável.
- Runbooks precisam ser conferidos no checkout antes de serem considerados evidência atual.
