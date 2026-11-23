import type { criarGestaoApuracoesRepasse } from "@/modules/financeiro/application/repasses/apuracoes";
import type { ListaCobrancas, DetalheCobranca } from "@/modules/financeiro/application/cobrancas";
import type { registrarApuracaoRepasseSchema } from "@/modules/financeiro/domain/repasses/apuracoes";
import type { z } from "zod";
type Gestao = ReturnType<typeof criarGestaoApuracoesRepasse>;
export type Lista = ListaCobrancas;
export type Conferencia = Awaited<ReturnType<Gestao["conferir"]>>;
export type Historico = Awaited<ReturnType<Gestao["historico"]>>;
export type Dados = { detalhe: DetalheCobranca; conferencia: Conferencia; historico: Historico };
export type Pedido = {
  corpo: z.output<typeof registrarApuracaoRepasseSchema> & {
    acao: "registrar";
    usuarioEsperadoId: string;
  };
  dados: Dados;
};
export const dataCivil = (s: string) => s.split("-").reverse().join("/");
export function moeda(valor: number) {
  const n = BigInt(valor),
    a = n < 0n ? -n : n;
  return `${n < 0n ? "−" : ""}R$ ${(a / 100n).toLocaleString("pt-BR")},${String(a % 100n).padStart(2, "0")}`;
}
export function chavePedido() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, (n) => n.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export const restricoes = {
  cobranca_cancelada: "A cobrança foi cancelada e exige conferência específica.",
  estrutura_requer_rateio: "Há várias unidades ou itens. É necessário definir um rateio.",
  pacote_requer_politica: "Pacotes precisam de uma política própria de rateio.",
  mensalidade_requer_politica: "Mensalidades precisam de uma política própria de rateio.",
  origem_avulsa_ausente: "A cobrança ainda não tem uma sessão avulsa identificada.",
  sessao_requer_conferencia: "A sessão ou sua revisão exige nova conferência financeira.",
  snapshot_incompativel: "O preço original precisa de conferência específica.",
  fixo_excede_base: "A comissão fixa supera o líquido da cobrança. Confira a regra após descontos.",
};
