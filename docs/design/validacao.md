# Validação da refatoração visual

## D-4.1 — Acessibilidade e responsividade (em andamento)

Em 04/12/2026, a suíte `npx playwright test --project=desktop --project=mobile --reporter=line` passou com 14 testes, sem capturas de tela. Ela verifica navegação por teclado, foco de diálogos, Escape, estados de erro e fluxo do protótipo em desktop e mobile.

Testes adicionais em `tests/e2e/interface.spec.ts` passaram em ambos os projetos: entrada pública e login sem rolagem horizontal em 375 px e 320 px; cinco módulos do protótipo sem rolagem horizontal em 320 px. A largura de 320 px verifica reflow estreito, mas não substitui teste com zoom real de 200%.

Revisão dos componentes compartilhados: botões e abas têm alvo mínimo de 44 px e foco visível; `Dialogo` e `Painel` usam diálogo modal e confinam a navegação por Tab; o menu lateral devolve o foco ao fechar. `globals.css` respeita `prefers-reduced-motion`.

Revisão adicional do menu lateral: ao fechar após a janela mudar de mobile para desktop, o foco retorna a um elemento visível do cabeçalho, pois o botão que abriu o menu fica oculto nessa largura. A correção foi revisada no código; a conferência com leitor de tela nas rotas autenticadas continua pendente.

No formulário de novo agendamento, o aviso de lista vazia agora é ligado ao respectivo seletor por `aria-describedby`. A mensagem sobre ausência de profissional aparece após escolher o paciente, quando a lista de profissionais pode ser consultada. Prettier, ESLint e TypeScript passaram; a leitura assistiva com sessão autenticada ainda precisa ser conferida.

Nos formulários de pacientes, os campos obrigatórios da exceção administrativa agora indicam essa condição e associam os erros de validação aos campos, tanto no cadastro inicial quanto nos complementos. A orientação de CPF opcional continua associada ao campo mesmo quando há erro. Verificação assistiva autenticada permanece pendente.

Contraste calculado para pares críticos de tokens: texto/fundo 13,51:1; texto secundário/branco 6,27:1; destaque/branco 7,24:1; texto suave/lateral 7,94:1; texto suave/fim do gradiente 4,59:1; branco/fim do gradiente 6,15:1; erro/fundo 5,65:1; sucesso/fundo 6,83:1; informação/fundo 6,30:1. Todos ultrapassam 4,5:1.

O teste `menu do protótipo mantém contraste` confere as cores computadas pelo Chromium para a legenda e o item ativo do menu, em desktop e mobile. Passou em ambos os projetos; não substitui a revisão das rotas autenticadas.

Pendente antes de encerrar D-4.1: percorrer as rotas autenticadas com as permissões de cada perfil usando teclado e leitor de tela; conferir reflow em 375 px e zoom real de 200% nessas rotas. Não usar registros reais na validação.

## D-4.2 — Regressões por perfil (em andamento)

Em 04/12/2026, `npm run lint`, `npm run build` e `npm run test:unit` passaram. A suíte unitária existente teve 113 testes aprovados; oito casos novos em `tests/unit/escopos-cinco-perfis.test.ts` passaram separadamente, com TypeScript e lint aprovados. O build produziu as rotas dinâmicas da aplicação e o artefato standalone. Os 14 testes de interface existentes passaram em desktop e mobile.

Os casos novos verificam escopos de admin, recepção, psicólogo, fisioterapeuta e financeiro para notas privadas, fisioterapia, agenda própria, relatórios próprios e acesso financeiro. Eles exercitam a política pura; não substituem testes de requisição ao servidor nem os fluxos completos com contas de cada perfil.

Rodada adicional: oito casos em `tests/unit/autorizacao-servidor-cinco-perfis.test.ts` passaram, cobrindo a consulta de perfil pelo autorizador do servidor, negativa auditada para nota privada e bloqueio de exportação de documento clínico fora da especialidade. O teste isolado de interface confirmou, em desktop e mobile, que pacientes, Agenda, prontuário e caixa redirecionam para login sem sessão. O ambiente Playwright recebe origem local e segredo aleatório por execução; nenhuma credencial de produção é usada.

Após essa alteração, a suíte completa de interface passou com 20 testes em desktop e mobile, sem capturas de tela.

Na tentativa anterior, o banco configurado no ambiente local recusou a conexão (`ECONNREFUSED`). Não houve seed nem escrita nessa tentativa. Por isso, a validação autenticada por perfil permanece pendente.

Em 05/12/2026, um banco PostgreSQL embutido e descartável foi usado para investigar a alternativa local. As 77 migrations foram aplicadas com sucesso; a consulta via Prisma encontrou os cinco perfis. Foram criadas apenas contas sintéticas e dois profissionais fictícios na instância temporária. O login de teste concluiu, mas as páginas autenticadas retornaram erro porque o banco embutido não iniciou a tempo as transações simultâneas exigidas pelo layout (`P2028`), mesmo com múltiplas conexões habilitadas. Esse resultado não demonstra falha no PostgreSQL completo nem valida os fluxos. Servidores e dados temporários foram removidos após o ensaio. O próximo teste autenticado precisa de uma instância PostgreSQL completa e isolada.

Pendente antes de encerrar D-4.2: executar cadastro e edição de paciente, agendamento, prontuário autorizado e cobrança com dados fictícios; verificar negações de acesso a nota privada, documentos e financeiro em rotas reais e na interface. Essas verificações ainda não foram declaradas aprovadas.

## D-4.3 — Roteiro para avaliação da prévia (preparado)

Usar uma conta de teste autorizada e registros fictícios. Antes de iniciar, confirmar que a prévia está acessível e anotar o endereço e o commit efetivamente publicado; o push de código, sozinho, não comprova a publicação.

1. Abrir em desktop e celular; conferir entrada, menu lateral, barra superior, foco visível e ausência de rolagem horizontal. Repetir os fluxos principais com teclado e zoom de 200%.
2. Em **Pacientes**, abrir um cadastro fictício e conferir resumo, abas, histórico e formulários de edição.
3. Em **Agenda**, conferir visão e novo agendamento; gerar prévia de série recorrente, verificar mensagens de impedimento e testar navegação sem mouse.
4. Em **Prontuário**, conferir a leitura e a edição apenas com perfil clínico autorizado. Confirmar que um perfil administrativo não vê notas privadas.
5. Em **Financeiro**, conferir cobranças, recebimentos, caixa e recibos com um perfil autorizado; observar tabelas, estados vazios, mensagens e confirmações.
6. Registrar cada problema com rota, perfil de teste, largura aproximada ou zoom, ação e resultado observado. Transformar o feedback em tarefa específica antes de marcar o item como aprovado.

Estado atual: roteiro preparado. A abertura autenticada em desktop/celular, o link e o commit da prévia ainda precisam de verificação no ambiente publicado.
