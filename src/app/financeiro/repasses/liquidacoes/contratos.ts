import type { criarGestaoLiquidacoesRepasse } from "@/modules/financeiro/application/repasses/liquidacoes";
import type { registrarLiquidacaoRepasseSchema } from "@/modules/financeiro/domain/repasses/comandos-liquidacao";
import type { z } from "zod";
type Gestao = ReturnType<typeof criarGestaoLiquidacoesRepasse>;
export type Profissionais = Awaited<ReturnType<Gestao["profissionais"]>>;
export type Conferencia = Awaited<ReturnType<Gestao["conferir"]>>;
export type Historico = Awaited<ReturnType<Gestao["historico"]>>;
export type Dados = {
  profissional: Profissionais["itens"][number];
  conferencia: Conferencia | null;
  bloqueio: string | null;
  historico: Historico;
};
export type Pedido = {
  dados: Dados;
  corpo: z.output<typeof registrarLiquidacaoRepasseSchema> & {
    acao: "registrar";
    usuarioEsperadoId: string;
  };
};
export const metodos = {
  pix: "Pix",
  dinheiro: "Dinheiro",
  cartao: "Cartão",
  transferencia: "Transferência",
  boleto: "Boleto",
};
export const estados = {
  sem_saldo: "Nenhum valor pendente para liquidar.",
  a_pagar: "Saldo disponível para registro de pagamento.",
  compensacao_necessaria:
    "Há ajustes negativos. Confira e confirme a compensação antes de registrar.",
  compensacao_sem_pagamento: "Os créditos e ajustes se anulam. O registro não gera saída no caixa.",
  credito_a_compensar:
    "Há crédito a compensar em direitos futuros. Não é possível registrar pagamento agora.",
  limite_excedido: "O total excede o limite de uma operação e exige tratamento específico.",
};
