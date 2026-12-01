# Diário de execução

## 01/12/2026 — Correção da prontidão operacional

Conferência identificou que o checkout de publicação não continha ferramentas de
operação, testes nem configurações citados como disponíveis. Recuperados do
histórico `cf5b8a9`: scripts de operação, testes focais e procedimentos. Mantidas
as versões atuais das dependências.

T-7.5 a T-7.9 reabertas; critérios sem comprovação deixaram de estar marcados como
concluídos. O histórico das decisões foi preservado e as notas de 13–14/11 foram
identificadas como históricas. Recriado `docs/estado-atual.md`.

Primeira rodada após recuperação: 68 testes aprovados, uma suíte não coletada
porque o marcador `server-only` impede importação em Node comum. Adicionado mock
somente desse marcador na suíte de supervisão; código de produção preservado.

Não houve leitura de `.env.local`, screenshots, regressão completa, deploy,
rotação de segredo, instalação de alertas ou acesso ao banco de produção.
Credenciais de Vercel/Neon ausentes no processo e ferramentas dos provedores não
disponíveis; validações externas e profissionais continuam explicitamente abertas.

Verificação posterior encontrou importação sem uso em psicologia, acesso direto
ao banco na camada de interface e sincronização de estado no efeito do menu.
Corrigidos: remoção da importação, contexto de navegação movido para infraestrutura
de identidade e preferência financeira com `useSyncExternalStore`, snapshot de
servidor estável e fallback em memória. A escolha explícita de fechar o submenu
agora prevalece inclusive na rota financeira. Dois testes cobrem notificação,
remoção da assinatura e armazenamento bloqueado. Arquivos apontados pelo Prettier
receberam somente formatação, além das correções descritas.

Resultado focal final: **83/83 testes**, 14 arquivos, 8,18s, em
`.local/validacao/operacao-20261201-final.log` (`npm run test:unit`). Não representa
reexecução dos milhares de testes históricos nem ensaio de banco/produção.
Ambiente desta rodada: Node 26.8.1; a aplicação declara Node 24.x, portanto esta
rodada não substitui validação no runtime de produção.

O typecheck detectou incompatibilidades das ferramentas históricas com o estado
atual: `passWithNoTests` movido para a configuração raiz do Vitest e etapa
`anonimizacao` adicionada à fixture em memória (sem cadastro a anonimizar).
Dois cenários novos comprovam a sequência completa da fixture e interrupção
antes da conferência quando a anonimização falha. Não é restore de produção.

Verificação final: **`npm run check` aprovado, saída 0**, incluindo ESLint sem
avisos, TypeScript e Prettier global. Log: `.local/validacao/check-20261201.log`.
Nenhum deploy ou push foi executado. Pendências operacionais externas permanecem
abertas nos documentos de backup, carga, release, acessibilidade e entrega.
