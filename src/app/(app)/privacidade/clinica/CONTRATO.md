# Integração clínica — contrato conciliado

UI conciliada com clinica-http.ts e application/clinica/consultas.ts. O registro final abaixo substitui as pendências descritas no histórico desta integração.

- GET somente `acao=listar`, `usuarioEsperadoId`, `recurso`: retorna pedidos, parcelas e aprovacoes.
- Seleção por lista própria com estado, tipo e versão; nenhum UUID digitado. `pacienteNome` é opcional até confirmação do nome mínimo no DTO pelo backend.
- POST usa `operacao`, não `acao`. Conferir envia pedido/recurso/versão e recebe fontesHash, registros {id,revisao,texto}, aprovacao.
- Registros renderizados como texto JSON formatado, nunca HTML. Checkbox permanece desmarcado; aprovação anterior é exibida como decisão existente, sem nova aprovação automática.
- Gerar não envia categorias; backend fixa categoria clínica.
- Aprovação anterior é restaurada da conferência atual. Parcela não é restaurada da lista ainda: DTO atual não comprova TTL e vínculo com a aprovação atual. Solicitar ao backend metadados de parcela elegível (ID, aprovação vinculada, expiração, status de baixa e validade atual) antes habilitar recuperação.
- Troca de recurso/pedido limpa conteúdo e decisão local. Troca de conta detectada antes de chamadas limpa também listagem. Aba oculta esconde registros e decisões, zera checkbox; retorno exige nova conferência autenticada.

Pendente confirmação final do backend/main; não declarar fluxo operacional. Ferramenta send_input indisponível nesta sessão. Testes por análise de código, sem browser/imagens. Não há garantia de salvamento do arquivo após commit de baixa única.

## Listagem GET disponível

`GET /api/privacidade/clinica?acao=listar&usuarioEsperadoId=<uuid>&recurso=fisioterapia` (ou registroPsicologico). Retorna `{pedidos,parcelas,aprovacoes,hasMore}`. Pedidos: id,pacienteId,pacienteNome,versao,tipo,estado. Parcelas: id,solicitacaoId,solicitacaoVersao,recurso,quantidadeFontes,baixada. Aprovações: id,solicitacaoId,solicitacaoVersao,acao. Máximo100 por coleção, aviso se hasMore; metadados não atestam vigência de fontes/TTL. Parcelas/aprovações restritas aos pedidos retornados com vínculo atual. Conferência retorna texto próprio auditado com ação ler: UI deve limpar contexto e mascarar ao perder visibilidade. Nenhuma persistência local.

## Conciliação final por leitura de código

`pacienteNome` é obrigatório no resultado SQL; `hasMore` indica truncamento de pedidos OU parcelas, sem cursor disponível. UI informa limitação sem prometer paginação. Não restaura parcela histórica: geração nova permanece explícita.

Retornos conferidos: aprovar/revogar retornam `{id, acao}`; gerar retorna `{id, solicitacaoId, solicitacaoVersao, estado:"preparada", categoria:"clinico", parcial:true}`. Leitura de `id` pela UI é compatível em ambos. Corrigida revogação para enviar `confirmarParcelaPropria:true`, obrigatório no schema comum. O tipo SQL de pedidos no backend declara apenas id/pacienteNome apesar de selecionar também versão/estado/tipo/pacienteId; informar main para completar anotação backend, sem alteração fora do write-set.

Campos novos substituem as pendências antigas de nome/restauração acima. Restauração de parcela não é requisito desta entrega. Integração HTTP ponta a ponta permanece a cargo do main; testes UI são por código.

## Entrega estável para build

Conciliado com docs/privacidade/clinica-http.md final. UUIDv4 via getRandomValues para HTTP LAN/Tailscale, sem Math.random/fallback. Controle de geração invalida conferência em andamento após visibilitychange, mesmo se aba retornar antes da resposta. Reexibição exige nova conferência. Focais: oito testes aprovados, lint aprovado, sem browser/imagens. Build integrado pertence ao main.
