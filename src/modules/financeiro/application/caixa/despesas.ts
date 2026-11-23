import { createHash } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import {
  ConflitoDespesa,
  consultarDespesaSchema,
  listarDespesasSchema,
  criarDespesaSchema,
  liquidarDespesaSchema,
} from "../../domain/despesas";
import { AuditoriaFinanceiraIndisponivel } from "../precos";
import { travarRazao } from "../recebiveis";

type Tx = Prisma.TransactionClient;
const hash = (pedido: unknown) => createHash("sha256").update(JSON.stringify(pedido)).digest("hex");

async function registrarEvento(
  tx: Tx,
  ator: Solicitante,
  recurso: "despesa" | "liquidacao_despesa",
  registroId: string,
  correlacaoId: string,
) {
  try {
    await tx.eventoFinanceiro.create({
      data: {
        clinicaId: ator.clinicaId,
        atorId: ator.id,
        recurso,
        registroId,
        acao: "criar",
        correlacaoId,
      },
    });
  } catch {
    throw new AuditoriaFinanceiraIndisponivel();
  }
}

function conferirReenvio(anterior: string, atual: string) {
  if (anterior !== atual)
    throw new ConflitoDespesa(
      "PEDIDO_DIVERGENTE",
      "Esta solicitação já foi usada com outros dados.",
    );
}

const selecaoDespesa = {
  id: true,
  descricao: true,
  favorecidoNome: true,
  valorCentavos: true,
  vencimento: true,
  liquidacao: { select: { id: true, metodo: true, liquidadoEm: true } },
} as const;

type DadosDespesa = Prisma.DespesaGetPayload<{ select: typeof selecaoDespesa }>;
function despesaPublica(despesa: DadosDespesa) {
  return {
    ...despesa,
    vencimento: despesa.vencimento.toISOString().slice(0, 10),
    liquidacao: despesa.liquidacao && {
      ...despesa.liquidacao,
      liquidadoEm: despesa.liquidacao.liquidadoEm.toISOString(),
    },
  };
}
export function criarGestaoDespesas(banco: PrismaClient) {
  return {
    criar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction((tx) => criarDespesaNaTransacao(tx, ator, entrada), { timeout: 20000 }),

    liquidar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction((tx) => liquidarDespesaNaTransacao(tx, ator, entrada), { timeout: 20000 }),

    obter: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "ler");
        const { despesaId } = consultarDespesaSchema.parse(entrada);
        const despesa = await tx.despesa.findUnique({
          where: { id_clinicaId: { id: despesaId, clinicaId: ator.clinicaId } },
          select: selecaoDespesa,
        });
        if (!despesa) throw new AcessoNegado();
        return despesaPublica(despesa);
      }),

    listar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(async (tx) => {
        await autorizar(tx, ator, "financeiro", "listar");
        const pedido = listarDespesasSchema.parse(entrada);
        const cursor = pedido.depois
          ? await tx.despesa.findFirst({
              where: { id: pedido.depois, clinicaId: ator.clinicaId },
              select: { id: true, criadoEm: true },
            })
          : null;
        if (pedido.depois && !cursor) throw new AcessoNegado();
        const linhas = await tx.despesa.findMany({
          where: {
            clinicaId: ator.clinicaId,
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
          select: selecaoDespesa,
        });
        const pagina = linhas.slice(0, 20);
        return {
          itens: pagina.map(despesaPublica),
          proximo: linhas.length > 20 ? pagina.at(-1)!.id : null,
        };
      }),
  };
}

export async function criarDespesaNaTransacao(tx: Tx, ator: Solicitante, entrada: unknown) {
  await autorizar(tx, ator, "financeiro", "criar");
  const pedido = criarDespesaSchema.parse(entrada);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "criar");
  const pedidoHash = hash(pedido);
  const escopo = {
    clinicaId: ator.clinicaId,
    autorId: ator.id,
    chavePedido: pedido.chavePedido,
  };
  const anterior = await tx.despesa.findUnique({
    where: { clinicaId_autorId_chavePedido: escopo },
  });
  if (anterior) {
    conferirReenvio(anterior.pedidoHash, pedidoHash);
    return { id: anterior.id, reutilizado: true };
  }
  const despesa = await tx.despesa.create({
    data: { ...pedido, ...escopo, pedidoHash, vencimento: new Date(pedido.vencimento) },
  });
  await registrarEvento(tx, ator, "despesa", despesa.id, pedido.chavePedido);
  return { id: despesa.id, reutilizado: false };
}

export async function liquidarDespesaNaTransacao(tx: Tx, ator: Solicitante, entrada: unknown) {
  await autorizar(tx, ator, "financeiro", "alterar");
  const pedido = liquidarDespesaSchema.parse(entrada);
  await travarRazao(tx, ator.clinicaId);
  await autorizar(tx, ator, "financeiro", "alterar");
  const pedidoHash = hash(pedido);
  const escopo = {
    clinicaId: ator.clinicaId,
    autorId: ator.id,
    chavePedido: pedido.chavePedido,
  };
  const anterior = await tx.liquidacaoDespesa.findUnique({
    where: { clinicaId_autorId_chavePedido: escopo },
  });
  if (anterior) {
    conferirReenvio(anterior.pedidoHash, pedidoHash);
    return { id: anterior.id, despesaId: anterior.despesaId, reutilizado: true };
  }
  const despesa = await tx.despesa.findUnique({
    where: { id_clinicaId: { id: pedido.despesaId, clinicaId: ator.clinicaId } },
    select: { liquidacao: { select: { id: true } } },
  });
  if (!despesa) throw new AcessoNegado();
  if (despesa.liquidacao)
    throw new ConflitoDespesa("JA_LIQUIDADA", "Esta despesa já foi liquidada.");
  const liquidadoEm = new Date(pedido.liquidadoEm);
  if (liquidadoEm.getTime() > Date.now())
    throw new ConflitoDespesa("DATA", "A liquidação não pode estar no futuro.");
  const liquidacao = await tx.liquidacaoDespesa.create({
    data: { ...pedido, ...escopo, pedidoHash, liquidadoEm },
  });
  await registrarEvento(tx, ator, "liquidacao_despesa", liquidacao.id, pedido.chavePedido);
  return { id: liquidacao.id, despesaId: pedido.despesaId, reutilizado: false };
}
