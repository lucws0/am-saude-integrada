import { z } from "zod";
import { centavosSchema } from "../precos";
import { apurarRepasseRecebido } from "./recebimentos";

const id = z.uuid().transform((v) => v.toLowerCase());
const unidade = z.strictObject({
  id,
  profissionalId: id.nullable(),
  baseCentavos: centavosSchema,
  comissaoCentavos: centavosSchema,
  elegivelAnterior: z.boolean(),
  elegivelAtual: z.boolean(),
});
export const rateioRepasseSchema = z.strictObject({
  clinicaId: id,
  cobrancaId: id,
  modalidade: z.enum(["pacote", "mensalidade"]),
  politicaId: id,
  versaoPolitica: z.number().int().min(1).max(2147483647),
  metodoRateio: z.literal("maiores_medias_v1"),
  baseTotalCentavos: centavosSchema,
  comissaoTotalCentavos: centavosSchema,
  recebidoAnteriorCentavos: centavosSchema,
  recebidoAtualCentavos: centavosSchema,
  unidades: z.array(unidade).min(1).max(1000),
});
export class ConflitoRateioRepasse extends Error {
  constructor(
    readonly codigo:
      | "COMPOSICAO"
      | "DUPLICIDADE"
      | "COMISSAO"
      | "RECEBIMENTO"
      | "PROFISSIONAL"
      | "LIMITE_UNIDADES",
    mensagem: string,
  ) {
    super(mensagem);
  }
}
type Unidade = z.output<typeof unidade>;
/**
 * Centavos são ordenados por base/(alocado+1), com desempate pelo ID da unidade.
 * As cotas floor(R*base/B) já pertencem ao prefixo de R centavos dessa ordem:
 * seus quocientes são >= B/R; os seguintes são menores. Restam menos de N passos,
 * sem iterar até o valor monetário. Pesos não dependem da elegibilidade da sessão.
 */
function distribuir(recebido: number, unidades: readonly Unidade[], base: bigint) {
  if (base === 0n) return unidades.map(() => 0);
  const r = BigInt(recebido),
    pesos = unidades.map((u) => BigInt(u.baseCentavos));
  const valores = pesos.map((p) => (r * p) / base);
  let restante = r - valores.reduce((s, v) => s + v, 0n);
  while (restante > 0n) {
    let melhor = -1;
    for (let i = 0; i < unidades.length; i++) {
      if (valores[i] >= pesos[i]) continue;
      if (melhor < 0 || pesos[i] * (valores[melhor] + 1n) > pesos[melhor] * (valores[i] + 1n))
        melhor = i;
    }
    if (melhor < 0) throw new Error("Rateio inconsistente com a base conferida.");
    valores[melhor]++;
    restante--;
  }
  return valores.map(Number);
}
/**
 * Cálculo interno sem efeitos: composição, comissões e elegibilidade devem vir de
 * snapshots completos conferidos pelo servidor. Referência de política não prova aprovação.
 */
export function apurarRateioRepasse(entrada: unknown) {
  const p = rateioRepasseSchema.parse(entrada);
  if (p.modalidade === "pacote" && p.unidades.length > 500)
    throw new ConflitoRateioRepasse("LIMITE_UNIDADES", "O pacote excede quinhentas unidades.");
  const vistos = new Set<string>();
  let base = 0n,
    comissao = 0n;
  for (const u of p.unidades) {
    if (vistos.has(u.id))
      throw new ConflitoRateioRepasse("DUPLICIDADE", "Há unidades repetidas na composição.");
    vistos.add(u.id);
    base += BigInt(u.baseCentavos);
    comissao += BigInt(u.comissaoCentavos);
    if (u.comissaoCentavos > u.baseCentavos)
      throw new ConflitoRateioRepasse("COMISSAO", "A comissão da unidade excede sua base.");
    if ((u.elegivelAnterior || u.elegivelAtual) && !u.profissionalId)
      throw new ConflitoRateioRepasse(
        "PROFISSIONAL",
        "Unidade elegível exige profissional identificado.",
      );
  }
  if (base !== BigInt(p.baseTotalCentavos))
    throw new ConflitoRateioRepasse(
      "COMPOSICAO",
      "A composição deve conservar toda a base contratada.",
    );
  if (comissao !== BigInt(p.comissaoTotalCentavos))
    throw new ConflitoRateioRepasse(
      "COMISSAO",
      "As comissões alocadas devem conservar o total contratado.",
    );
  if (
    p.recebidoAnteriorCentavos > p.baseTotalCentavos ||
    p.recebidoAtualCentavos > p.baseTotalCentavos
  )
    throw new ConflitoRateioRepasse(
      "RECEBIMENTO",
      "Recebimentos não podem exceder a base contratada.",
    );
  const unidadesOrdenadas = [...p.unidades].sort((a, b) => (a.id < b.id ? -1 : 1));
  const anterior = distribuir(p.recebidoAnteriorCentavos, unidadesOrdenadas, base);
  const atual = distribuir(p.recebidoAtualCentavos, unidadesOrdenadas, base);
  const profissionais = new Map<
    string,
    {
      profissionalId: string;
      direitoAnteriorCentavos: number;
      direitoAtualCentavos: number;
      movimentoCentavos: number;
    }
  >();
  let reservadoAnterior = 0,
    reservadoAtual = 0,
    direitoAnterior = 0,
    direitoAtual = 0;
  const unidades = unidadesOrdenadas.map((u, i) => {
    // A comissão foi alocada pela composição; isto não cria nova regra comercial fixa.
    const a = apurarRepasseRecebido({
      baseElegivelCentavos: u.baseCentavos,
      regra: { tipo: "fixo", valorCentavos: u.comissaoCentavos },
      recebidoAnteriorCentavos: anterior[i],
      recebidoAtualCentavos: atual[i],
    });
    const antes = u.elegivelAnterior ? a.direitoAnteriorCentavos : 0,
      depois = u.elegivelAtual ? a.direitoAtualCentavos : 0;
    if (!u.elegivelAnterior) reservadoAnterior += anterior[i];
    if (!u.elegivelAtual) reservadoAtual += atual[i];
    direitoAnterior += antes;
    direitoAtual += depois;
    if (u.profissionalId) {
      const f = profissionais.get(u.profissionalId) ?? {
        profissionalId: u.profissionalId,
        direitoAnteriorCentavos: 0,
        direitoAtualCentavos: 0,
        movimentoCentavos: 0,
      };
      f.direitoAnteriorCentavos += antes;
      f.direitoAtualCentavos += depois;
      f.movimentoCentavos += depois - antes;
      profissionais.set(u.profissionalId, f);
    }
    return Object.freeze({
      ...u,
      recebidoAnteriorCentavos: anterior[i],
      recebidoAtualCentavos: atual[i],
      direitoAnteriorCentavos: antes,
      direitoAtualCentavos: depois,
      movimentoCentavos: depois - antes,
    });
  });
  return Object.freeze({
    clinicaId: p.clinicaId,
    cobrancaId: p.cobrancaId,
    modalidade: p.modalidade,
    politicaId: p.politicaId,
    versaoPolitica: p.versaoPolitica,
    metodoRateio: p.metodoRateio,
    baseTotalCentavos: p.baseTotalCentavos,
    comissaoTotalCentavos: p.comissaoTotalCentavos,
    recebidoAnteriorCentavos: p.recebidoAnteriorCentavos,
    recebidoAtualCentavos: p.recebidoAtualCentavos,
    recebidoReservadoAnteriorCentavos: reservadoAnterior,
    recebidoReservadoAtualCentavos: reservadoAtual,
    direitoAnteriorCentavos: direitoAnterior,
    direitoAtualCentavos: direitoAtual,
    movimentoCentavos: direitoAtual - direitoAnterior,
    unidades: Object.freeze(unidades),
    profissionais: Object.freeze(
      [...profissionais.values()]
        .sort((a, b) => (a.profissionalId < b.profissionalId ? -1 : 1))
        .map((f) => Object.freeze(f)),
    ),
  });
}
