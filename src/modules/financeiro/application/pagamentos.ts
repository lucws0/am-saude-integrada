import { createHash } from "node:crypto";
import { z } from "zod";
import {
  Prisma,
  type PrismaClient,
  type Pagamento,
} from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import {
  registrarPagamentoSchema,
  estornarPagamentoSchema,
  ConflitoPagamento,
} from "../domain/pagamentos";
import { consultarSaldos, travarRazao } from "./recebiveis";
import { AuditoriaFinanceiraIndisponivel } from "./precos";
import { sqlStateFinanceiro } from "../infrastructure/erros-postgres";
import { normalizarNome } from "../../pacientes/domain/paciente";
import { dataFinanceiraNoFuso, derivarSaldoCobranca } from "../domain/cobrancas";
type Tx = Prisma.TransactionClient;
const hash = (d: unknown) => createHash("sha256").update(JSON.stringify(d)).digest("hex");
async function evento(
  tx: Tx,
  ator: Solicitante,
  recurso: "pagamento" | "estorno_pagamento",
  registroId: string,
  acao: "criar" | "estornar",
  correlacaoId: string,
) {
  try {
    await tx.eventoFinanceiro.create({
      data: { clinicaId: ator.clinicaId, atorId: ator.id, recurso, registroId, acao, correlacaoId },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
}
async function projetar(tx: Tx, ator: Solicitante, linhas: Pagamento[]) {
  const ids = linhas.map((p) => p.id),
    recibos = await tx.reciboPagamento.findMany({
      where: { clinicaId: ator.clinicaId, pagamentoId: { in: ids } },
    });
  const estornos = await tx.estornoPagamento.findMany({
    where: { clinicaId: ator.clinicaId, pagamentoId: { in: ids } },
    select: { pagamentoId: true, criadoEm: true },
  });
  const reversoes = ids.length
    ? await tx.$queryRaw<
        { pagamentoId: string; total: bigint }[]
      >`SELECT "pagamentoId",sum("valorCentavos")::bigint total FROM "ReversaoAlocacaoPagamento" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "pagamentoId" IN (${Prisma.join(ids)}) GROUP BY "pagamentoId"`
    : [];
  const nomes = ids.length
    ? await tx.$queryRaw<
        { pagamentoId: string; pacienteNome: string }[]
      >`SELECT DISTINCT a."pagamentoId",p.nome "pacienteNome" FROM "AlocacaoPagamento" a JOIN "Cobranca" c ON c.id=a."cobrancaId" JOIN "Paciente" p ON p.id=c."pacienteId" WHERE c."clinicaId"=${ator.clinicaId}::uuid AND a."pagamentoId" IN (${Prisma.join(ids)}) ORDER BY a."pagamentoId",p.nome LIMIT 1000`
    : [];
  return linhas.map((p) => {
    const recibo = recibos.find((r) => r.pagamentoId === p.id);
    if (!recibo) throw new Error("Referência administrativa indisponível.");
    const e = estornos.find((e) => e.pagamentoId === p.id);
    return {
      id: p.id,
      pacientes: nomes.filter((n) => n.pagamentoId === p.id).map((n) => n.pacienteNome),
      metodo: p.metodo,
      valorCentavos: p.valorCentavos,
      recebidoEm: p.recebidoEm.toISOString(),
      criadoEm: p.criadoEm.toISOString(),
      recibo: `REC-${String(recibo.numero).padStart(8, "0")}`,
      revertidoPorAlocacaoCentavos: Number(
        reversoes.find((r) => r.pagamentoId === p.id)?.total ?? 0n,
      ),
      recebidoLiquidoCentavos: e
        ? 0
        : p.valorCentavos - Number(reversoes.find((r) => r.pagamentoId === p.id)?.total ?? 0n),
      estornado: !!e,
      estornadoEm: e?.criadoEm.toISOString() ?? null,
    };
  });
}
function traduzir(e: unknown): never {
  if (["23505", "40001", "40P01"].includes(sqlStateFinanceiro(e) ?? ""))
    throw new ConflitoPagamento(
      "CONCORRENCIA",
      "A operação encontrou concorrência. Consulte o registro antes de reenviar.",
    );
  throw e;
}
export function criarGestaoPagamentos(banco: PrismaClient) {
  return {
    async contexto(ator: Solicitante) {
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "recebimento", "listar");
        const c = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        let podeEstornar = true;
        try {
          await autorizar(tx, ator, "financeiro", "alterar");
        } catch (e) {
          if (!(e instanceof AcessoNegado)) throw e;
          podeEstornar = false;
        }
        return { fuso: c.fusoHorario, podeEstornar };
      });
    },
    async registrar(ator: Solicitante, entrada: unknown) {
      const d = registrarPagamentoSchema.parse(entrada),
        pedidoHash = hash(d);
      try {
        return await banco.$transaction(
          async (tx) => {
            await autorizar(tx, ator, "recebimento", "criar");
            await travarRazao(tx, ator.clinicaId);
            await autorizar(tx, ator, "recebimento", "criar");
            const existente = await tx.pagamento.findFirst({
              where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
            });
            if (existente) {
              if (existente.pedidoHash !== pedidoHash)
                throw new ConflitoPagamento(
                  "PEDIDO_DIVERGENTE",
                  "A solicitação já foi usada com outros dados.",
                );
              return { ...(await projetar(tx, ator, [existente]))[0], reutilizado: true };
            }
            if (Date.parse(d.recebidoEm) > Date.now())
              throw new ConflitoPagamento("DATA", "O recebimento não pode estar no futuro.");
            const cobrancas = await tx.cobranca.findMany({
              where: {
                clinicaId: ator.clinicaId,
                id: { in: d.alocacoes.map((a) => a.cobrancaId) },
              },
            });
            if (cobrancas.length !== d.alocacoes.length) throw new AcessoNegado();
            const { saldos } = await consultarSaldos(tx, ator, cobrancas);
            for (const a of d.alocacoes) {
              const saldo = saldos.get(a.cobrancaId)!;
              if (saldo.estado === "cancelado" || a.valorCentavos > saldo.saldoCentavos)
                throw new ConflitoPagamento(
                  "SALDO",
                  "O saldo mudou, está cancelado ou é menor que o valor informado. Atualize as pendências e confira as alocações.",
                );
            }
            const p = await tx.pagamento.create({
              data: {
                clinicaId: ator.clinicaId,
                autorId: ator.id,
                chavePedido: d.chavePedido,
                pedidoHash,
                metodo: d.metodo,
                valorCentavos: d.valorCentavos,
                recebidoEm: new Date(d.recebidoEm),
              },
            });
            await tx.alocacaoPagamento.createMany({
              data: d.alocacoes.map((a) => ({ ...a, pagamentoId: p.id })),
            });
            await evento(tx, ator, "pagamento", p.id, "criar", d.chavePedido);
            return { ...(await projetar(tx, ator, [p]))[0], reutilizado: false };
          },
          { timeout: 15000 },
        );
      } catch (e) {
        return traduzir(e);
      }
    },
    async estornar(ator: Solicitante, entrada: unknown) {
      const d = estornarPagamentoSchema.parse(entrada),
        pedidoHash = hash(d);
      try {
        return await banco.$transaction(async (tx) => {
          await autorizar(tx, ator, "financeiro", "alterar");
          await travarRazao(tx, ator.clinicaId);
          await autorizar(tx, ator, "financeiro", "alterar");
          const existente = await tx.estornoPagamento.findFirst({
            where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: d.chavePedido },
          });
          if (existente) {
            if (existente.pedidoHash !== pedidoHash)
              throw new ConflitoPagamento(
                "PEDIDO_DIVERGENTE",
                "Solicitação de estorno já usada com outros dados.",
              );
            return { id: existente.pagamentoId, reutilizado: true };
          }
          const p = await tx.pagamento.findFirst({
            where: { id: d.pagamentoId, clinicaId: ator.clinicaId },
          });
          if (!p) throw new AcessoNegado();
          if (await tx.estornoPagamento.findUnique({ where: { pagamentoId: p.id } }))
            throw new ConflitoPagamento(
              "JA_ESTORNADO",
              "O pagamento já foi estornado. Consulte o histórico.",
            );
          const [parcial] = await tx.$queryRaw<
            { possui: boolean }[]
          >`SELECT EXISTS(SELECT 1 FROM "ReversaoAlocacaoPagamento" WHERE "pagamentoId"=${p.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid) possui`;
          if (parcial.possui)
            throw new ConflitoPagamento(
              "SALDO",
              "Pagamento possui reversões por alocação. O estorno integral permanece bloqueado.",
            );
          const creditados = await tx.$queryRaw<{ id: string }[]>`SELECT p.id FROM "Pacote" p
            JOIN "ItemCobranca" i ON i.id=p."itemCobrancaId"
            JOIN "AlocacaoPagamento" a ON a."cobrancaId"=i."cobrancaId"
            WHERE a."pagamentoId"=${p.id}::uuid AND p."clinicaId"=${ator.clinicaId}::uuid
            AND EXISTS(SELECT 1 FROM "MovimentoPacote" m WHERE m."pacoteId"=p.id AND m.tipo='credito')
            AND NOT EXISTS(SELECT 1 FROM "MovimentoPacote" m WHERE m."pacoteId"=p.id AND m.tipo='cancelamento') LIMIT 1`;
          if (creditados.length)
            throw new ConflitoPagamento(
              "SALDO",
              "Cancele o crédito do pacote antes de estornar. Pacotes com uso exigem ajuste aprovado.",
            );
          const e = await tx.estornoPagamento.create({
            data: {
              clinicaId: ator.clinicaId,
              autorId: ator.id,
              pagamentoId: p.id,
              chavePedido: d.chavePedido,
              pedidoHash,
              motivo: d.motivo,
            },
          });
          await evento(tx, ator, "estorno_pagamento", e.id, "estornar", d.chavePedido);
          return { id: p.id, reutilizado: false };
        });
      } catch (e) {
        return traduzir(e);
      }
    },
    async pendencias(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ termo: z.string().trim().max(80).default(""), depois: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "recebimento", "listar");
        await travarRazao(tx, ator.clinicaId);
        const termo = normalizarNome(d.termo),
          c = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          }),
          hoje = dataFinanceiraNoFuso(new Date(), c.fusoHorario);
        let cursor: Prisma.Sql = Prisma.empty;
        if (d.depois) {
          const x = await tx.cobranca.findFirst({
            where: { id: d.depois, clinicaId: ator.clinicaId },
          });
          if (
            !x ||
            !(await tx.paciente.findFirst({
              where: {
                id: x.pacienteId,
                clinicaId: ator.clinicaId,
                OR: [{ nomeBusca: { contains: termo } }, { nomeSocialBusca: { contains: termo } }],
              },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          cursor = Prisma.sql`AND (c.vencimento,c.id)>(${x.vencimento}::date,${x.id}::uuid)`;
        }
        const linhas = await tx.$queryRaw<
          {
            id: string;
            pacienteNome: string;
            pagadorNome: string;
            vencimento: Date;
            liquidoCentavos: number;
            recebido: bigint;
          }[]
        >`
    SELECT c.id,p.nome "pacienteNome",COALESCE(r.nome,p.nome) "pagadorNome",c.vencimento,obrigacao_liquida_cobranca(c.id)::integer AS "liquidoCentavos",v.recebido
    FROM "Cobranca" c JOIN "Paciente" p ON p.id=c."pacienteId" LEFT JOIN "ResponsavelPaciente" r ON r.id=c."responsavelId"
    CROSS JOIN LATERAL (SELECT COALESCE(sum(recebido_liquido_alocacao(a.id)),0)::bigint recebido FROM "AlocacaoPagamento" a WHERE a."cobrancaId"=c.id AND NOT EXISTS(SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=a."pagamentoId")) v
    WHERE c."clinicaId"=${ator.clinicaId}::uuid AND (p."nomeBusca" LIKE ${`%${termo}%`} OR p."nomeSocialBusca" LIKE ${`%${termo}%`})
    AND NOT EXISTS(SELECT 1 FROM "CancelamentoCobranca" x WHERE x."cobrancaId"=c.id) AND obrigacao_liquida_cobranca(c.id)>v.recebido ${cursor} ORDER BY c.vencimento,c.id LIMIT 21`;
        return {
          itens: linhas.slice(0, 20).map((l) => ({
            id: l.id,
            pacienteNome: l.pacienteNome,
            pagadorNome: l.pagadorNome,
            vencimento: l.vencimento.toISOString().slice(0, 10),
            liquidoCentavos: l.liquidoCentavos,
            ...derivarSaldoCobranca({
              liquidoCentavos: l.liquidoCentavos,
              recebidoCentavos: Number(l.recebido),
              vencimento: l.vencimento.toISOString().slice(0, 10),
              hoje,
              cancelado: false,
            }),
            dataReferencia: hoje,
          })),
          proximo: linhas.length > 20 ? linhas[19].id : null,
        };
      });
    },
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({ depois: z.uuid().optional(), cobrancaId: z.uuid().optional() })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "recebimento", "listar");
        await travarRazao(tx, ator.clinicaId);
        if (
          d.cobrancaId &&
          !(await tx.cobranca.findFirst({
            where: { id: d.cobrancaId, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const filtro = d.cobrancaId
          ? Prisma.sql`AND EXISTS(SELECT 1 FROM "AlocacaoPagamento" a WHERE a."pagamentoId"=p.id AND a."cobrancaId"=${d.cobrancaId}::uuid)`
          : Prisma.empty;
        let pagina = Prisma.empty;
        if (d.depois) {
          const c = await tx.pagamento.findFirst({
            where: { clinicaId: ator.clinicaId, id: d.depois },
          });
          if (
            !c ||
            (d.cobrancaId &&
              !(await tx.alocacaoPagamento.findUnique({
                where: { pagamentoId_cobrancaId: { pagamentoId: c.id, cobrancaId: d.cobrancaId } },
                select: { id: true },
              })))
          )
            throw new AcessoNegado();
          pagina = Prisma.sql`AND (p."criadoEm",p.id)<(${c.criadoEm}::timestamptz,${c.id}::uuid)`;
        }
        const linhas = await tx.$queryRaw<
          Pagamento[]
        >`SELECT p.* FROM "Pagamento" p WHERE p."clinicaId"=${ator.clinicaId}::uuid ${filtro} ${pagina} ORDER BY p."criadoEm" DESC,p.id DESC LIMIT 21`;
        return {
          itens: await projetar(tx, ator, linhas.slice(0, 20)),
          proximo: linhas.length > 20 ? linhas[19].id : null,
        };
      });
    },
    async obter(ator: Solicitante, entrada: unknown) {
      const { id } = z.strictObject({ id: z.uuid() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "recebimento", "ler");
        await travarRazao(tx, ator.clinicaId);
        const p = await tx.pagamento.findFirst({ where: { id, clinicaId: ator.clinicaId } });
        if (!p) throw new AcessoNegado();
        const alocacoes = await tx.alocacaoPagamento.findMany({
          where: { pagamentoId: p.id },
          orderBy: { cobrancaId: "asc" },
          select: { cobrancaId: true, valorCentavos: true },
        });
        const cobs = await tx.cobranca.findMany({
          where: { clinicaId: ator.clinicaId, id: { in: alocacoes.map((a) => a.cobrancaId) } },
        });
        const { saldos } = await consultarSaldos(tx, ator, cobs);
        const pacientes = await tx.paciente.findMany({
          where: { clinicaId: ator.clinicaId, id: { in: cobs.map((c) => c.pacienteId) } },
          select: { id: true, nome: true },
        });
        return {
          ...(await projetar(tx, ator, [p]))[0],
          alocacoes: alocacoes.map((a) => {
            const c = cobs.find((c) => c.id === a.cobrancaId)!;
            return {
              ...a,
              pacienteNome: pacientes.find((p) => p.id === c.pacienteId)!.nome,
              saldoAtualCentavos: saldos.get(c.id)!.saldoCentavos,
            };
          }),
        };
      });
    },
  };
}
export type ListaPagamentos = Awaited<
  ReturnType<ReturnType<typeof criarGestaoPagamentos>["listar"]>
>;
export type DetalhePagamento = Awaited<
  ReturnType<ReturnType<typeof criarGestaoPagamentos>["obter"]>
>;
export type PendenciasRecebimento = Awaited<
  ReturnType<ReturnType<typeof criarGestaoPagamentos>["pendencias"]>
>;
