# Homologação de acessibilidade (T-7.6)

**Atualizado em:** 01/12/2026.

## Status

**Concluído/aceito por decisão explícita do operador em 01/12/2026, com ressalvas.** O operador autorizou encerrar T-7.6 no `task.md`, embora a validação assistiva humana com leitor de tela e a regressão completa não tenham sido executadas nesta etapa. Isto é **aceite operacional**, não evidência técnica nova nem aprovação normativa/profissional de acessibilidade.

`task.md` registra verificação automatizada prévia de 12/12 cenários desktop/mobile (`tests/e2e/acessibilidade.spec.ts`) e observa que o leitor de tela humano permanece pendente. **No checkout atual não há `tests/e2e/acessibilidade.spec.ts`**, portanto essa evidência automatizada não pôde ser reexecutada aqui e não é reivindicada como nova validação nesta data.

## Escopo da validação pendente (residual aceito)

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

Para cada item acima: data, ambiente/build, navegador, sistema operacional, leitor de tela/versão, avaliador, resultado (`passa`/`falha`), passo exato de reprodução e captura/observação sem dados reais. Falhas críticas bloqueiam T-7.6; falhas não críticas devem ser classificadas com responsável e prazo. **Execução não realizada nesta etapa; residual aceito pelo operador em 01/12/2026.**

## Limites conhecidos

- Testes automatizados, quando presentes, não provam qualidade de leitura por leitor de tela.
- Este documento registra aceite operacional, não aprovação humana de leitor de tela nem validação profissional/normativa.
- A regressão completa permanece separada e adiada por decisão prévia; o adiamento não equivale a aprovação, e foi aceito como residual em 01/12/2026.
