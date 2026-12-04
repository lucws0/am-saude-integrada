import { createHash } from "node:crypto";
import { z } from "zod";
import type {
  Prisma,
  PrismaClient,
  RegraPreco,
} from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { comandoPrecoSchema, consultaPrecoSchema, ConflitoPreco } from "../domain/comandos-precos";
import { selecionarPreco, calcularRepasseCentavos, regraRepasseSchema } from "../domain/precos";
import { sqlStateFinanceiro } from "../infrastructure/erros-postgres";
type Tx = Prisma.TransactionClient;
const iso = (s: string) => new Date(s).toISOString();
const hash = (d: unknown) => createHash("sha256").update(JSON.stringify(d)).digest("hex");
const versao = () =>
  new ConflitoPreco(
    "VERSAO",
    "A regra mudou ou já possui sucessora. Consulte a lista antes de programar outro preço.",
  );
export class AuditoriaFinanceiraIndisponivel extends Error {
  constructor() {
    super("Não foi possível registrar a operação financeira.");
  }
}
function repasse(r: RegraPreco) {
  return regraRepasseSchema.parse(
    r.repasseTipo === "fixo"
      ? { tipo: "fixo", valorCentavos: r.repasseValor }
      : { tipo: "percentual", pontosBase: r.repasseValor },
  );
}
function dadosRegra(r: RegraPreco) {
  return {
    id: r.id,
    clinicaId: r.clinicaId,
    servicoId: r.servicoId,
    profissionalId: r.profissionalId,
    inicioEm: r.inicioEm.toISOString(),
    fimEm: r.fimEm?.toISOString() ?? null,
    valorCentavos: r.valorCentavos,
    repasse: repasse(r),
  };
}
function meta(r: RegraPreco) {
  const { clinicaId, ...d } = dadosRegra(r);
  void clinicaId;
  return { ...d, versao: r.versao, anteriorId: r.anteriorId, criadoEm: r.criadoEm.toISOString() };
}
async function evento(
  tx: Tx,
  ator: Solicitante,
  recurso: "regra_preco" | "snapshot_preco",
  id: string,
  acao: "criar" | "substituir" | "aplicar",
  chave: string,
) {
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso,
        registroId: id,
        acao,
        correlacaoId: chave,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
}
async function contexto(
  tx: Tx,
  ator: Solicitante,
  servicoId: string,
  profissionalId: string | null,
  ativos: boolean,
) {
  const s = await tx.servico.findFirst({
    where: { id: servicoId, clinicaId: ator.clinicaId, ...(ativos ? { ativo: true } : {}) },
    select: { id: true, nome: true },
  });
  if (!s) throw new AcessoNegado();
  if (profissionalId) {
    if (
      !(await tx.profissional.findFirst({
        where: {
          id: profissionalId,
          clinicaId: ator.clinicaId,
          ...(ativos ? { ativo: true } : {}),
          ...(ativos
            ? {
                usuario: {
                  is: {
                    clinicaId: ator.clinicaId,
                    ativo: true,
                    desativadoEm: null,
                    perfis: {
                      some: { perfil: { codigo: { in: ["psicologo", "fisioterapeuta"] } } },
                    },
                  },
                },
              }
            : {}),
        },
        select: { id: true },
      }))
    )
      throw new AcessoNegado();
  }
  return s;
}
async function selecionar(tx: Tx, ator: Solicitante, d: z.infer<typeof consultaPrecoSchema>) {
  await contexto(tx, ator, d.servicoId, d.profissionalId, false);
  const instante = new Date(d.instante);
  const regras = await tx.regraPreco.findMany({
    where: {
      clinicaId: ator.clinicaId,
      servicoId: d.servicoId,
      OR: [{ profissionalId: null }, { profissionalId: d.profissionalId }],
      inicioEm: { lte: instante },
      AND: [{ OR: [{ fimEm: null }, { fimEm: { gt: instante } }] }],
    },
  });
  return selecionarPreco({ ...d, clinicaId: ator.clinicaId }, regras.map(dadosRegra));
}
function traduzir(e: unknown): never {
  const code = sqlStateFinanceiro(e);
  if (code === "23P01")
    throw new ConflitoPreco(
      "SOBREPOSICAO",
      "Já há uma regra nesse período e escopo. Consulte a vigência ou programe a sucessora.",
    );
  if (code === "23505" || code === "40001" || code === "40P01") throw versao();
  throw e;
}
/** Conferência interna sem criar snapshot, auditoria ou recibo. */
export async function simularPrecoNaTransacao(tx: Tx, ator: Solicitante, entrada: unknown) {
  await autorizar(tx, ator, "financeiro", "criar");
  const d = consultaPrecoSchema.parse(entrada);
  const preco = await selecionar(tx, ator, d);
  return { regraPrecoId: preco.regraPrecoId, valorCentavos: preco.valorCentavos };
}
/** Compartilha a transação do comando financeiro: falhas posteriores revertem snapshot e auditoria. */
export async function aplicarSnapshotNaTransacao(tx: Tx, ator: Solicitante, entrada: unknown) {
  const d = consultaPrecoSchema.extend({ chavePedido: z.uuid() }).parse(entrada),
    q = { servicoId: d.servicoId, profissionalId: d.profissionalId, instante: iso(d.instante) },
    pedidoHash = hash(q);
  await autorizar(tx, ator, "financeiro", "criar");
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`snapshot-preco:${ator.clinicaId}:${d.chavePedido}`},0))`;
  await autorizar(tx, ator, "financeiro", "criar");
  const existente = await tx.snapshotPreco.findFirst({
    where: { clinicaId: ator.clinicaId, chavePedido: d.chavePedido },
  });
  if (existente) {
    if (existente.pedidoHash !== pedidoHash)
      throw new ConflitoPreco(
        "PEDIDO_DIVERGENTE",
        "A referência de aplicação já foi usada com outro contexto.",
      );
    return { id: existente.id, conteudo: existente.conteudo, reutilizado: true };
  }
  const snapshot = await selecionar(tx, ator, q);
  const r = await tx.snapshotPreco.create({
    data: {
      clinicaId: ator.clinicaId,
      autorId: ator.id,
      regraPrecoId: snapshot.regraPrecoId,
      servicoId: d.servicoId,
      profissionalId: d.profissionalId,
      chavePedido: d.chavePedido,
      pedidoHash,
      conteudo: snapshot,
    },
  });
  await evento(tx, ator, "snapshot_preco", r.id, "aplicar", d.chavePedido);
  return { id: r.id, conteudo: r.conteudo, reutilizado: false };
}

export function criarGestaoPrecos(banco: PrismaClient) {
  return {
    async contexto(ator: Solicitante) {
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        const c = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        return { fuso: c.fusoHorario, agora: new Date().toISOString() };
      });
    },
    async opcoes(ator: Solicitante, entrada: unknown) {
      const d = z
        .strictObject({
          tipo: z.enum(["servico", "profissional"]),
          servicoId: z.uuid().optional(),
          depois: z.uuid().optional(),
        })
        .parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        if (d.depois) {
          const cursor =
            d.tipo === "servico"
              ? await tx.servico.findFirst({
                  where: { id: d.depois, clinicaId: ator.clinicaId },
                  select: { id: true },
                })
              : await tx.profissional.findFirst({
                  where: { id: d.depois, clinicaId: ator.clinicaId },
                  select: { id: true },
                });
          if (!cursor) throw new AcessoNegado();
        }
        const pagina = d.depois ? { id: { gt: d.depois } } : {};
        if (d.tipo === "servico") {
          const itens = await tx.servico.findMany({
            where: { clinicaId: ator.clinicaId, ...pagina },
            select: { id: true, nome: true, ativo: true, especialidade: true },
            orderBy: { id: "asc" },
            take: 21,
          });
          return {
            tipo: d.tipo,
            itens: itens.slice(0, 20),
            proximo: itens.length > 20 ? itens[19].id : null,
          };
        }
        if (!d.servicoId) throw new AcessoNegado();
        await contexto(tx, ator, d.servicoId, null, false);
        if (
          d.depois &&
          !(await tx.profissional.findFirst({
            where: {
              id: d.depois,
              clinicaId: ator.clinicaId,
              ativo: true,
              usuario: {
                is: {
                  clinicaId: ator.clinicaId,
                  ativo: true,
                  desativadoEm: null,
                  perfis: {
                    some: { perfil: { codigo: { in: ["psicologo", "fisioterapeuta"] } } },
                  },
                },
              },
            },
            select: { id: true },
          }))
        )
          throw new AcessoNegado();
        const itens = await tx.profissional.findMany({
          where: {
            clinicaId: ator.clinicaId,
            ativo: true,
            ...pagina,
            usuario: {
              is: {
                clinicaId: ator.clinicaId,
                ativo: true,
                desativadoEm: null,
                perfis: {
                  some: { perfil: { codigo: { in: ["psicologo", "fisioterapeuta"] } } },
                },
              },
            },
          },
          select: { id: true, nome: true, ativo: true },
          orderBy: { id: "asc" },
          take: 21,
        });
        return {
          tipo: d.tipo,
          itens: itens.slice(0, 20),
          proximo: itens.length > 20 ? itens[19].id : null,
        };
      });
    },
    async listar(ator: Solicitante, entrada: unknown) {
      const d = z.strictObject({ servicoId: z.uuid(), depois: z.uuid().optional() }).parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        await contexto(tx, ator, d.servicoId, null, false);
        const where = { clinicaId: ator.clinicaId, servicoId: d.servicoId };
        const cursor = d.depois
          ? await tx.regraPreco.findFirst({ where: { ...where, id: d.depois } })
          : null;
        if (d.depois && !cursor) throw new AcessoNegado();
        const linhas = await tx.regraPreco.findMany({
          where: {
            ...where,
            ...(cursor
              ? {
                  OR: [
                    { criadoEm: { lt: cursor.criadoEm } },
                    { criadoEm: cursor.criadoEm, id: { lt: cursor.id } },
                  ],
                }
              : {}),
          },
          orderBy: [{ criadoEm: "desc" }, { id: "desc" }],
          take: 21,
        });
        const itens = linhas.slice(0, 20),
          profissionais = await tx.profissional.findMany({
            where: {
              clinicaId: ator.clinicaId,
              id: { in: itens.flatMap((r) => (r.profissionalId ? [r.profissionalId] : [])) },
            },
            select: { id: true, nome: true },
          }),
          nomes = new Map(profissionais.map((p) => [p.id, p.nome]));
        return {
          itens: itens.map((r) => ({
            ...meta(r),
            profissionalNome: r.profissionalId
              ? (nomes.get(r.profissionalId) ?? "Profissional")
              : null,
          })),
          proximo: linhas.length > 20 ? itens[19].id : null,
        };
      });
    },
    async salvar(ator: Solicitante, entrada: unknown) {
      try {
        return await banco.$transaction(
          async (tx) => {
            await autorizar(tx, ator, "financeiro", "criar");
            const p = comandoPrecoSchema.parse(entrada),
              d = {
                ...p,
                inicioEm: iso(p.inicioEm),
                ...(p.acao === "criar" ? { fimEm: p.fimEm ? iso(p.fimEm) : null } : {}),
              },
              pedidoHash = hash(d);
            await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${`preco:${ator.clinicaId}:${ator.id}:${p.chavePedido}`},0))`;
            await autorizar(tx, ator, "financeiro", "criar");
            const existente = await tx.regraPreco.findFirst({
              where: { clinicaId: ator.clinicaId, autorId: ator.id, chavePedido: p.chavePedido },
            });
            if (existente) {
              if (existente.pedidoHash !== pedidoHash)
                throw new ConflitoPreco(
                  "PEDIDO_DIVERGENTE",
                  "O identificador já foi usado com outros dados. Consulte a lista e gere uma nova solicitação.",
                );
              return { ...meta(existente), reutilizado: true };
            }
            let servicoId: string,
              profissionalId: string | null,
              anteriorId: string | null = null;
            if (p.acao === "criar") {
              servicoId = p.servicoId;
              profissionalId = p.profissionalId;
            } else {
              await tx.$queryRaw`SELECT id FROM "RegraPreco" WHERE id=${p.anteriorId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR UPDATE`;
              await autorizar(tx, ator, "financeiro", "alterar");
              const anterior = await tx.regraPreco.findFirst({
                where: { id: p.anteriorId, clinicaId: ator.clinicaId },
              });
              if (!anterior) throw new AcessoNegado();
              if (anterior.versao !== p.versao || anterior.fimEm !== null) throw versao();
              const inicio = new Date(d.inicioEm);
              if (inicio.getTime() <= Date.now() || inicio <= anterior.inicioEm)
                throw new ConflitoPreco(
                  "VIGENCIA",
                  "A sucessora deve começar no futuro, depois do início da regra atual.",
                );
              servicoId = anterior.servicoId;
              profissionalId = anterior.profissionalId;
              anteriorId = anterior.id;
              await contexto(tx, ator, servicoId, profissionalId, true);
              const n = await tx.regraPreco.updateMany({
                where: {
                  id: anterior.id,
                  clinicaId: ator.clinicaId,
                  versao: p.versao,
                  fimEm: null,
                },
                data: { fimEm: inicio, versao: { increment: 1 } },
              });
              if (!n.count) throw versao();
            }
            await contexto(tx, ator, servicoId, profissionalId, true);
            const r = await tx.regraPreco.create({
              data: {
                clinicaId: ator.clinicaId,
                servicoId,
                profissionalId,
                autorId: ator.id,
                chavePedido: p.chavePedido,
                pedidoHash,
                inicioEm: new Date(d.inicioEm),
                fimEm: p.acao === "criar" && p.fimEm ? new Date(p.fimEm) : null,
                valorCentavos: p.valorCentavos,
                repasseTipo: p.repasse.tipo,
                repasseValor:
                  p.repasse.tipo === "fixo" ? p.repasse.valorCentavos : p.repasse.pontosBase,
                anteriorId,
              },
            });
            await evento(
              tx,
              ator,
              "regra_preco",
              r.id,
              p.acao === "criar" ? "criar" : "substituir",
              p.chavePedido,
            );
            return { ...meta(r), reutilizado: false };
          },
          { timeout: 15000 },
        );
      } catch (e) {
        return traduzir(e);
      }
    },
    async simular(ator: Solicitante, entrada: unknown) {
      const d = consultaPrecoSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        const snapshot = await selecionar(tx, ator, d);
        return {
          snapshot,
          repasseTotalCentavos: calcularRepasseCentavos(snapshot.valorCentavos, snapshot.repasse),
        };
      });
    },
    /** Uso transacional pelo financeiro; não há endpoint público que aplique um snapshot isolado. */
    async aplicarSnapshot(ator: Solicitante, entrada: unknown) {
      return banco.$transaction((tx) => aplicarSnapshotNaTransacao(tx, ator, entrada));
    },
  };
}
export type ListaPrecos = Awaited<ReturnType<ReturnType<typeof criarGestaoPrecos>["listar"]>>;
export type SimulacaoPreco = Awaited<ReturnType<ReturnType<typeof criarGestaoPrecos>["simular"]>>;
