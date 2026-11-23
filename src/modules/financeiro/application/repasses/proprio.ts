import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import { planejarLiquidacaoRepasse, ConflitoSaldoRepasse } from "../../domain/repasses/liquidacao";

const saldoSchema = z.strictObject({});
const historicoSchema = z.strictObject({
  depois: z.number().int().min(1).max(2147483647).optional(),
});
type Tx = Prisma.TransactionClient;
async function identidade(tx: Tx, ator: Solicitante) {
  const e = await autorizar(tx, ator, "relatorioProprio", "ler");
  if (!e.proprioProfissional || !e.profissionalId) throw new AcessoNegado();
  return e.profissionalId;
}
async function preparar(tx: Tx, ator: Solicitante) {
  const id = await identidade(tx, ator);
  await travarRazao(tx, ator.clinicaId);
  if ((await identidade(tx, ator)) !== id) throw new AcessoNegado();
  return id;
}
async function conferirVinculo(tx: Tx, ator: Solicitante, id: string) {
  if ((await identidade(tx, ator)) !== id) throw new AcessoNegado();
}
type EstadoSaldo =
  "conferido" | "apuracao_desatualizada" | "base_incompativel" | "limite_composicao";
type Saldo = {
  estado: EstadoSaldo;
  saldo: null | Pick<
    ReturnType<typeof planejarLiquidacaoRepasse>,
    | "creditosCentavos"
    | "ajustesNegativosCentavos"
    | "saldoLiquidoCentavos"
    | "pagamentoPrevistoCentavos"
    | "estado"
  >;
};
/** Leitura própria. Não reutiliza DTOs administrativos nem concede acesso ao financeiro. */
export function criarConsultaRepasseProprio(banco: PrismaClient) {
  return {
    saldo: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          const id = await preparar(tx, ator);
          saldoSchema.parse(entrada);
          const p = await tx.profissional.findFirst({
            where: { id, clinicaId: ator.clinicaId, usuarioId: ator.id },
            select: { id: true, nome: true },
          });
          if (!p) throw new AcessoNegado();
          const clinica = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          const [s] = await tx.$queryRaw<
            {
              posicoes: Prisma.JsonValue;
              quantidade: number;
              incompativel: boolean;
              desatualizada: boolean;
            }[]
          >`SELECT posicoes,quantidade,incompativel,desatualizada FROM saldo_liquidacao_repasse(${ator.clinicaId}::uuid,${id}::uuid)`;
          let resultado: Saldo;
          if (s.quantidade > 1000) resultado = { estado: "limite_composicao", saldo: null };
          else if (s.incompativel) resultado = { estado: "base_incompativel", saldo: null };
          else if (s.desatualizada) resultado = { estado: "apuracao_desatualizada", saldo: null };
          else {
            try {
              const plano = planejarLiquidacaoRepasse({
                clinicaId: ator.clinicaId,
                profissionalId: id,
                posicoes: s.posicoes,
              });
              resultado = {
                estado: "conferido",
                saldo: {
                  creditosCentavos: plano.creditosCentavos,
                  ajustesNegativosCentavos: plano.ajustesNegativosCentavos,
                  saldoLiquidoCentavos: plano.saldoLiquidoCentavos,
                  pagamentoPrevistoCentavos: plano.pagamentoPrevistoCentavos,
                  estado: plano.estado,
                },
              };
            } catch (e) {
              if (!(e instanceof ConflitoSaldoRepasse)) throw e;
              // Invariantes de contexto/duplicidade não são estados de negócio recuperáveis.
              if (e.codigo === "BASE_INCOMPATIVEL")
                resultado = { estado: "base_incompativel", saldo: null };
              else if (e.codigo === "APURACAO_DESATUALIZADA")
                resultado = { estado: "apuracao_desatualizada", saldo: null };
              else throw e;
            }
          }
          await conferirVinculo(tx, ator, id);
          return {
            profissional: p,
            fusoHorario: clinica.fusoHorario,
            escopo: "apuracoes_registradas" as const,
            ...resultado,
          };
        },
        { timeout: 20000 },
      ),
    historico: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          const id = await preparar(tx, ator);
          const d = historicoSchema.parse(entrada);
          if (
            d.depois &&
            !(await tx.liquidacaoRepasse.findFirst({
              where: { clinicaId: ator.clinicaId, profissionalId: id, versao: d.depois },
              select: { id: true },
            }))
          )
            throw new AcessoNegado();
          const linhas = await tx.liquidacaoRepasse.findMany({
            where: {
              clinicaId: ator.clinicaId,
              profissionalId: id,
              ...(d.depois ? { versao: { lt: d.depois } } : {}),
            },
            orderBy: { versao: "desc" },
            take: 21,
            select: {
              id: true,
              versao: true,
              creditosCentavos: true,
              ajustesNegativosCentavos: true,
              valorCentavos: true,
              metodo: true,
              liquidadoEm: true,
              criadoEm: true,
            },
          });
          await conferirVinculo(tx, ator, id);
          return {
            profissionalId: id,
            itens: linhas.slice(0, 20).map((l) => ({
              id: l.id,
              versao: l.versao,
              creditosCentavos: Number(l.creditosCentavos),
              ajustesNegativosCentavos: Number(l.ajustesNegativosCentavos),
              valorCentavos: l.valorCentavos,
              metodo: l.metodo,
              liquidadoEm: l.liquidadoEm?.toISOString() ?? null,
              criadoEm: l.criadoEm.toISOString(),
            })),
            proximo: linhas.length > 20 ? linhas[19].versao : null,
          };
        },
        { timeout: 20000 },
      ),
  };
}
