import { z } from "zod";
import { centavosSchema } from "../precos";
import { calcularSaldoPacote, pacoteSchema } from "../pacotes/saldo";
import { ConflitoRessarcimento, hashConteudo } from "./contratos";
import { snapshotComposicaoPacoteSchema } from "../repasses/composicao-pacote";

const id = z.uuid().transform((v) => v.toLowerCase());
const vendaSchema = z.strictObject({
  clinicaId: id,
  pacoteId: id,
  cobrancaId: id,
  cancelada: z.boolean(),
  encerrada: z.boolean(),
  quantidadeItens: z.literal(1),
  precoUnitarioOriginalCentavos: centavosSchema,
  brutoCentavos: centavosSchema,
  descontoCentavos: centavosSchema,
  liquidoCentavos: centavosSchema,
  alocacoes: z
    .array(
      z.strictObject({
        id,
        pagamentoId: id,
        cobrancaId: id,
        recebidoLiquidoCentavos: centavosSchema,
      }),
    )
    .min(1)
    .max(1000),
});

/**
 * Simulação pura da política escolhida. Fontes devem ser carregadas e reconferidas
 * pelo servidor sob o lock do razão. Não encerra créditos nem executa reversão.
 * A primeira versão aceita somente a venda original integralmente quitada, sem
 * descontos, seguindo as restrições atuais da composição de pacotes.
 */
export function simularEncerramentoRegraA(pacote: unknown, eventos: unknown, venda: unknown) {
  const p = pacoteSchema.parse(pacote),
    v = vendaSchema.parse(venda);
  const saldo = calcularSaldoPacote(p, eventos);
  const recusar = (codigo: string, mensagem: string): never => {
    throw new ConflitoRessarcimento(codigo, mensagem);
  };
  if (v.clinicaId !== p.clinicaId || v.pacoteId !== p.id)
    recusar("ESCOPO", "A venda não pertence ao pacote e à clínica conferidos.");
  if (v.cancelada || v.encerrada || saldo.estado !== "ativo")
    recusar("ESTADO", "O pacote deve estar ativo e ainda não encerrado.");
  if (saldo.reservadas !== 0)
    recusar("RESERVAS", "Libere ou remaneje as reservas antes de encerrar o pacote.");
  if (saldo.livres === 0) recusar("SEM_SALDO", "Não há sessões não utilizadas para ressarcir.");
  const totalOriginal = BigInt(v.precoUnitarioOriginalCentavos) * BigInt(p.quantidade);
  if (
    v.descontoCentavos !== 0 ||
    totalOriginal !== BigInt(v.brutoCentavos) ||
    v.brutoCentavos !== v.liquidoCentavos ||
    totalOriginal === 0n
  )
    recusar("VENDA", "O preço e a quantidade devem corresponder à venda original sem descontos.");
  const vistos = new Set<string>();
  let recebido = 0n;
  for (const a of v.alocacoes) {
    if (vistos.has(a.id) || a.cobrancaId !== v.cobrancaId)
      recusar("ALOCACAO", "Alocação repetida ou de outra cobrança.");
    vistos.add(a.id);
    recebido += BigInt(a.recebidoLiquidoCentavos);
  }
  if (recebido !== totalOriginal)
    recusar("QUITACAO", "A venda deve estar integralmente quitada, sem reversões anteriores.");
  const ressarcimento = BigInt(saldo.livres) * BigInt(v.precoUnitarioOriginalCentavos);
  // Ordem canônica: a mesma fonte produz o mesmo plano, independentemente do SELECT.
  let restante = ressarcimento;
  const reversoes = [...v.alocacoes]
    .sort((a, b) => a.id.localeCompare(b.id))
    .flatMap((a) => {
      const disponivel = BigInt(a.recebidoLiquidoCentavos);
      const valor = disponivel < restante ? disponivel : restante;
      restante -= valor;
      return valor === 0n
        ? []
        : [
            {
              alocacaoId: a.id,
              pagamentoId: a.pagamentoId,
              cobrancaId: a.cobrancaId,
              valorCentavos: Number(valor),
            },
          ];
    });
  const fonte = {
    politica: "encerrar_nao_utilizadas_v1" as const,
    pacote: p,
    eventos,
    venda: { ...v, alocacoes: [...v.alocacoes].sort((a, b) => a.id.localeCompare(b.id)) },
  };
  return Object.freeze({
    politica: fonte.politica,
    fonteHash: hashConteudo(fonte),
    pacoteId: p.id,
    cobrancaId: v.cobrancaId,
    unidadesUtilizadas: saldo.consumidas,
    unidadesAEncerrar: saldo.livres,
    precoUnitarioOriginalCentavos: v.precoUnitarioOriginalCentavos,
    ressarcimentoCentavos: Number(ressarcimento),
    creditoCompensatorioCentavos: Number(ressarcimento),
    obrigacaoAposCentavos: Number(totalOriginal - ressarcimento),
    recebidoAposCentavos: Number(recebido - ressarcimento),
    dividaAposCentavos: 0 as const,
    reversoes,
    aplicada: false as const,
    transferenciaBancariaComprovada: false as const,
  });
}

/**
 * Projeta a composição após o encerramento sem diluir o recebido das sessões
 * utilizadas entre créditos encerrados. Não grava composição, APU ou liquidação.
 * Os vínculos utilizados devem ser obtidos do razão atual pelo servidor.
 */
export function projetarComposicaoRegraA(
  pacote: unknown,
  eventos: unknown,
  venda: unknown,
  composicao: unknown,
  vinculosConsumidos: unknown,
) {
  const plano = simularEncerramentoRegraA(pacote, eventos, venda);
  const p = pacoteSchema.parse(pacote);
  const original = snapshotComposicaoPacoteSchema.parse(composicao);
  const vinculos = z.array(id).max(500).parse(vinculosConsumidos);
  const consumidos = new Set(vinculos);
  // O saldo acima já validou ordem e transições; extraímos as fontes reais,
  // sem aceitar uma lista arbitrária de unidades informada pelo chamador.
  const movimentos = z
    .array(z.object({ id, tipo: z.string(), sessaoId: id.nullable() }))
    .parse(eventos);
  const ultimos = new Map<string, (typeof movimentos)[number]>();
  for (const m of movimentos) if (m.sessaoId) ultimos.set(m.sessaoId, m);
  const consumoAtual = new Set(
    [...ultimos.values()].filter((m) => m.tipo === "consumo").map((m) => m.id),
  );
  const falhar = (): never => {
    throw new ConflitoRessarcimento(
      "COMPOSICAO",
      "Reconcilie a composição com as sessões utilizadas antes do encerramento.",
    );
  };
  if (
    original.clinicaId !== p.clinicaId ||
    original.pacoteId !== p.id ||
    original.cobrancaId !== plano.cobrancaId ||
    original.unidades.length !== p.quantidade ||
    original.baseTotalCentavos !== plano.obrigacaoAposCentavos + plano.ressarcimentoCentavos ||
    original.recebidoCentavos !== original.baseTotalCentavos ||
    original.sequenciaRazao !== movimentos.length ||
    consumidos.size !== vinculos.length ||
    consumidos.size !== plano.unidadesUtilizadas ||
    vinculos.some((v) => !consumoAtual.has(v))
  )
    falhar();
  const vistos = new Set<string>(),
    ordens = new Set<number>(),
    encontrados = new Set<string>();
  let base = 0n,
    comissao = 0n;
  const unidades = original.unidades.map((u) => {
    if (
      vistos.has(u.id) ||
      ordens.has(u.ordem) ||
      u.ordem > p.quantidade ||
      u.baseCentavos !== plano.precoUnitarioOriginalCentavos ||
      u.comissaoCentavos > u.baseCentavos
    )
      falhar();
    vistos.add(u.id);
    ordens.add(u.ordem);
    base += BigInt(u.baseCentavos);
    comissao += BigInt(u.comissaoCentavos);
    const utilizada = u.vinculoId !== null && consumidos.has(u.vinculoId);
    if (utilizada) {
      if (
        !u.elegivel ||
        !u.profissionalId ||
        !u.sessaoId ||
        encontrados.has(u.vinculoId!) ||
        ultimos.get(u.sessaoId)?.id !== u.vinculoId ||
        (p.profissionalId !== null && u.profissionalId !== p.profissionalId)
      )
        falhar();
      encontrados.add(u.vinculoId!);
      return { ...u };
    }
    if (u.elegivel) falhar();
    return { ...u, baseCentavos: 0, comissaoCentavos: 0, elegivel: false };
  });
  if (
    encontrados.size !== consumidos.size ||
    base !== BigInt(original.baseTotalCentavos) ||
    comissao !== BigInt(original.comissaoTotalCentavos)
  )
    falhar();
  return snapshotComposicaoPacoteSchema.parse({
    ...original,
    baseTotalCentavos: plano.obrigacaoAposCentavos,
    recebidoCentavos: plano.recebidoAposCentavos,
    comissaoTotalCentavos: unidades.reduce((s, u) => s + u.comissaoCentavos, 0),
    unidades,
  });
}
