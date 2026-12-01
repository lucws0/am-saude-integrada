# Homologação de acessibilidade (T-7.6)

**Atualizado em:** 01/12/2026.

## Status

**Reaberto para validação operacional em 01/12/2026.** O encerramento administrativo anterior foi preservado no histórico; não comprova execução dos itens abaixo.

`task.md` registra verificação automatizada prévia de 12/12 cenários desktop/mobile (`tests/e2e/acessibilidade.spec.ts`). **No checkout atual não há `tests/e2e/acessibilidade.spec.ts`**, portanto essa evidência automatizada não pôde ser reexecutada aqui e não é reivindicada como nova validação nesta data.

## Pendências operacionais

- Validação assistiva humana com leitor de tela e teclado: não executada nesta etapa.
- Regressão completa: adiada por solicitação prévia; não executada nesta etapa.
- Verificação automatizada prévia: não reexecutada neste checkout (arquivo de teste ausente).

## Escopo da validação pendente

Fluxos críticos a validar com teclado e leitor de tela, no ambiente de homologação com dados fictícios:

- Login, recuperação/MFA e troca de credenciais.
- Cadastro e busca de paciente, vínculos e responsáveis.
- Agenda: criação, edição, recorrência/exceções e conflitos.
- Prontuário: psicologia, notas privadas, fisioterapia, adendos, anexos e documentos.
- Financeiro: cobranças, recebimentos, repasses e recibos.
- Exportação clínica e download privado.
- Páginas de erro, estados vazios, carregamento e negação de acesso.

## Checklist assistivo (executar com leitor de tela)

- [ ] Navegação completa por teclado sem armadilha de foco, incluindo modais e menus.
- [ ] Ordem de foco corresponde à ordem visual/lógica da leitura.
- [ ] Rótulos, instruções, obrigatoriedade e mensagens de erro são anunciados.
- [ ] Erros de validação são associados ao campo e anunciados sem depender só de cor.
- [ ] Tabelas/listas têm cabeçalhos, contexto e navegação compreensível.
- [ ] Botões e links têm nomes acessíveis e estados (desabilitado/ocupado) anunciados.
- [ ] Conteúdo clínico sensível não aparece em títulos de aba, URLs, dicas ou texto fantasma.
- [ ] Downloads privados e exportações informam claramente o resultado sem vazar conteúdo.
- [ ] Fluxos funcionam em desktop e mobile com zoom/reflow e sem perda de contexto.
- [ ] Negação de acesso retorna mensagem genérica, sem revelar existência de nota/registro.

## Evidência a registrar na execução

Para cada item acima: data, ambiente/build, navegador, sistema operacional, leitor de tela/versão, avaliador, resultado (`passa`/`falha`), passo exato de reprodução e observação textual sem dados reais (sem imagens). Falhas críticas bloqueiam a homologação; falhas não críticas devem ser classificadas com responsável e prazo. Execução não realizada nesta etapa.

## Limites conhecidos

- Testes automatizados, quando presentes, não provam qualidade de leitura por leitor de tela.
- Este documento não registra aprovação humana de leitor de tela nem validação profissional/normativa.
- A regressão completa permanece separada e adiada por decisão prévia; o adiamento não equivale a aprovação.
