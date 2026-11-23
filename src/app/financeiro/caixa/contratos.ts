import type { criarGestaoCaixaDiario } from "@/modules/financeiro/application/caixa/caixa-diario";
import type { criarGestaoDespesas } from "@/modules/financeiro/application/caixa/despesas";
import type { criarConsultaRecebimentosDiarios } from "@/modules/financeiro/application/caixa/recebimentos-diarios";
type Caixa = ReturnType<typeof criarGestaoCaixaDiario>;
type Despesas = ReturnType<typeof criarGestaoDespesas>;
export type Dia = Awaited<ReturnType<Caixa["consultarDia"]>>;
export type Conferencia = Awaited<ReturnType<Caixa["conferir"]>>;
export type Historico = Awaited<ReturnType<Caixa["historicoAjustes"]>>;
export type Lista = Awaited<ReturnType<Despesas["listar"]>>;
export type Despesa = Awaited<ReturnType<Despesas["obter"]>>;
export type Recebimentos = Awaited<ReturnType<ReturnType<typeof criarConsultaRecebimentosDiarios>>>;
export type Dados = {
  dia: Dia;
  conferencia: Conferencia | null;
  historico: Historico | null;
  despesas: Lista;
  recebimentos: Recebimentos;
};
export type Pedido = {
  recurso: "caixa" | "despesas";
  corpo: Record<string, unknown>;
  titulo: string;
  resumo: [string, string][];
};
export function moeda(valor: number | bigint) {
  const n = BigInt(valor),
    absoluto = n < 0n ? -n : n;
  return `${n < 0n ? "−" : ""}R$ ${(absoluto / 100n).toLocaleString("pt-BR")},${String(absoluto % 100n).padStart(2, "0")}`;
}
export const dataCivil = (data: string) => data.split("-").reverse().join("/");
export const metodos = {
  dinheiro: "Dinheiro",
  pix: "Pix",
  cartao: "Cartão",
  convenio: "Convênio",
  transferencia: "Transferência",
  boleto: "Boleto",
};
export function chavePedido() {
  const bytes = crypto.getRandomValues(new Uint8Array(16));
  bytes[6] = (bytes[6] & 15) | 64;
  bytes[8] = (bytes[8] & 63) | 128;
  const hex = Array.from(bytes, (b) => b.toString(16).padStart(2, "0")).join("");
  return `${hex.slice(0, 8)}-${hex.slice(8, 12)}-${hex.slice(12, 16)}-${hex.slice(16, 20)}-${hex.slice(20)}`;
}
