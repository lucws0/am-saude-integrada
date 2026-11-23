import type { carregarPainelMensal } from "@/modules/financeiro/infrastructure/mensalidades-repasses-http";
import type { criarGestaoCondicoesMensais } from "@/modules/financeiro/application/repasses/condicoes-mensais";
import type { criarGestaoComposicoesMensais } from "@/modules/financeiro/application/repasses/composicoes-mensais";
import type { criarGestaoApuracoesMensais } from "@/modules/financeiro/application/repasses/apuracoes-mensais";
export type Painel = Awaited<ReturnType<typeof carregarPainelMensal>>;
export type PreviaCondicoes = Awaited<
  ReturnType<ReturnType<typeof criarGestaoCondicoesMensais>["simular"]>
>;
export type PreviaComposicao = Awaited<
  ReturnType<ReturnType<typeof criarGestaoComposicoesMensais>["simular"]>
>;
export type Historicos = {
  condicoes: Awaited<ReturnType<ReturnType<typeof criarGestaoCondicoesMensais>["historico"]>>;
  composicoes: Awaited<ReturnType<ReturnType<typeof criarGestaoComposicoesMensais>["historico"]>>;
  apuracoes: Awaited<ReturnType<ReturnType<typeof criarGestaoApuracoesMensais>["historico"]>>;
};
export type Unidade = {
  ordem: number;
  vinculoId: string | null;
  base: string;
  comissao: string;
  elegivel: boolean;
};
export const moeda = (n: number) =>
  n.toLocaleString("pt-BR", { style: "currency", currency: "BRL", minimumFractionDigits: 2 });
export const centavos = (n: number) => moeda(n / 100);
export const entradaMoeda = (n: number) =>
  `${Math.trunc(n / 100)},${String(n % 100).padStart(2, "0")}`;
export const regrasMensais = {
  metodoRateio: "maiores_medias_v1",
  unidadesSemUso: "reservar_sem_repasse",
  faltas: "conferencia_explicita",
  cancelamentos: "conferencia_explicita",
  atribuicaoProfissional: "por_unidade_identificada",
  comissao: "alocacao_explicita",
  limiteUnidades: 1000,
} as const;
