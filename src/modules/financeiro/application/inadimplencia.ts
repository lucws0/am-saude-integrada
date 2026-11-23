import {
  Prisma,
  type Cobranca,
  type PrismaClient,
} from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { dataFinanceiraNoFuso } from "../domain/cobrancas";
import { consultaInadimplenciaSchema, derivarInadimplencia } from "../domain/inadimplencia";
import { consultarSaldos, travarRazao } from "./recebiveis";

export function criarConsultaInadimplencia(banco: PrismaClient) {
  return {
    async listar(ator: Solicitante, entrada: unknown) {
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        const d = consultaInadimplenciaSchema.parse(entrada);
        await travarRazao(tx, ator.clinicaId);
        await autorizar(tx, ator, "financeiro", "listar");
        const clinica = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const instante = new Date();
        const hoje = dataFinanceiraNoFuso(instante, clinica.fusoHorario);
        if (
          d.pacienteId &&
          !(await tx.paciente.findFirst({
            where: { id: d.pacienteId, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();

        if (
          d.profissionalId &&
          !(await tx.profissional.findFirst({
            where: { id: d.profissionalId, clinicaId: ator.clinicaId },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();

        // Elegibilidade é aplicada ANTES do LIMIT, inclusive para validar o cursor.
        const recorte = Prisma.sql`
          c."clinicaId"=${ator.clinicaId}::uuid
          ${d.pacienteId ? Prisma.sql`AND c."pacienteId"=${d.pacienteId}::uuid` : Prisma.empty}
          ${d.inicio ? Prisma.sql`AND c.vencimento >= ${d.inicio}::date` : Prisma.empty}
          ${d.fim ? Prisma.sql`AND c.vencimento <= ${d.fim}::date` : Prisma.empty}
          ${
            d.profissionalId
              ? Prisma.sql`AND EXISTS (
            SELECT 1 FROM "ItemCobranca" i
            LEFT JOIN "SnapshotPreco" sp ON sp.id=i."snapshotPrecoId" AND sp."clinicaId"=c."clinicaId"
            LEFT JOIN "Pacote" pc ON pc."itemCobrancaId"=i.id AND pc."clinicaId"=c."clinicaId" AND pc."pacienteId"=c."pacienteId"
            LEFT JOIN "CompetenciaMensalidade" cm ON cm.id=i."competenciaMensalidadeId" AND cm."clinicaId"=c."clinicaId"
            LEFT JOIN "ContratoMensalidade" ct ON ct.id=cm."contratoId" AND ct."clinicaId"=c."clinicaId" AND ct."pacienteId"=c."pacienteId"
            WHERE i."cobrancaId"=c.id AND (
              sp."profissionalId"=${d.profissionalId}::uuid OR
              pc."profissionalId"=${d.profissionalId}::uuid OR
              ct."profissionalId"=${d.profissionalId}::uuid
            )
          )`
              : Prisma.empty
          }
          ${
            d.metodo
              ? Prisma.sql`AND EXISTS (
            SELECT 1 FROM "AlocacaoPagamento" am
            JOIN "Pagamento" pm ON pm.id=am."pagamentoId" AND pm."clinicaId"=c."clinicaId"
            WHERE am."cobrancaId"=c.id AND pm.metodo=${d.metodo} AND recebido_liquido_alocacao(am.id)>0
              AND NOT EXISTS (SELECT 1 FROM "EstornoPagamento" em WHERE em."pagamentoId"=pm.id)
          )`
              : Prisma.empty
          }
          AND c.vencimento < ${hoje}::date
          AND NOT EXISTS (SELECT 1 FROM "CancelamentoCobranca" x WHERE x."cobrancaId"=c.id)
          AND obrigacao_liquida_cobranca(c.id) > COALESCE((
            SELECT sum(recebido_liquido_alocacao(a.id)) FROM "AlocacaoPagamento" a
            JOIN "Pagamento" p ON p.id=a."pagamentoId" AND p."clinicaId"=c."clinicaId"
            WHERE a."cobrancaId"=c.id
              AND NOT EXISTS (SELECT 1 FROM "EstornoPagamento" e WHERE e."pagamentoId"=p.id)
          ),0)`;
        const cursor = d.depois
          ? (
              await tx.$queryRaw<Pick<Cobranca, "id" | "vencimento">[]>`
              SELECT c.id,c.vencimento FROM "Cobranca" c
              WHERE ${recorte} AND c.id=${d.depois}::uuid`
            )[0]
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const linhas = await tx.$queryRaw<Cobranca[]>`
          SELECT c.* FROM "Cobranca" c WHERE ${recorte}
          ${cursor ? Prisma.sql`AND (c.vencimento,c.id)>(${cursor.vencimento}::date,${cursor.id}::uuid)` : Prisma.empty}
          ORDER BY c.vencimento ASC,c.id ASC LIMIT 21`;
        const pagina = linhas.slice(0, 20);
        const { saldos } = await consultarSaldos(tx, ator, pagina);
        const itens = pagina.map((c) => {
          const saldo = saldos.get(c.id)!;
          const vencimento = c.vencimento.toISOString().slice(0, 10);
          const posicao = derivarInadimplencia({
            liquidoCentavos: saldo.recebidoCentavos + saldo.saldoCentavos,
            recebidoCentavos: saldo.recebidoCentavos,
            cancelado: saldo.estado === "cancelado",
            vencimento,
            instante,
            fusoHorario: clinica.fusoHorario,
          });
          if (!posicao.emAtraso) throw new Error("Posição de inadimplência inconsistente.");
          return {
            id: c.id,
            pacienteId: c.pacienteId,
            vencimento,
            saldoCentavos: posicao.saldoCentavos,
            diasEmAtraso: posicao.diasEmAtraso,
          };
        });
        return {
          itens,
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
          hoje,
          fusoHorario: clinica.fusoHorario,
        };
      });
    },
  };
}
