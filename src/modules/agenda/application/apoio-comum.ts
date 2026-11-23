import { createHash } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { filtroLeituraPrisma, filtroAlteracaoPrisma } from "../../../shared/auth/policies/filtros";
import { ErroAgenda } from "../domain/configuracao";
export const resultadoApoioSchema = z.strictObject({
  id: z.uuid(),
  versao: z.number().int().positive(),
  sessaoId: z.uuid().nullable(),
});
export type ResultadoApoio = z.infer<typeof resultadoApoioSchema>;
export const ausenteApoio = () =>
  new ErroAgenda(404, "ITEM_INDISPONIVEL", "Registro indisponível para este acesso.");
export async function iniciarComando(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  chavePedido: string,
  entrada: unknown,
) {
  const pedidoHash = createHash("sha256").update(JSON.stringify(entrada)).digest("hex");
  await tx.$queryRaw`SELECT 1 FROM pg_advisory_xact_lock(hashtextextended(${`apoio:${ator.clinicaId}:${ator.id}:${chavePedido}`},0))`;
  const anterior = await tx.comandoApoioAgenda.findUnique({
    where: {
      clinicaId_atorId_chavePedido: { clinicaId: ator.clinicaId, atorId: ator.id, chavePedido },
    },
  });
  if (anterior && anterior.pedidoHash !== pedidoHash)
    throw new ErroAgenda(
      409,
      "PEDIDO_DIVERGENTE",
      "Este envio já foi usado com outros dados. Inicie um novo envio.",
    );
  return { pedidoHash, anterior: anterior ? resultadoApoioSchema.parse(anterior.resultado) : null };
}
export async function concluirComando(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  chavePedido: string,
  pedidoHash: string,
  resultado: ResultadoApoio,
) {
  await tx.comandoApoioAgenda.create({
    data: { clinicaId: ator.clinicaId, atorId: ator.id, chavePedido, pedidoHash, resultado },
  });
  return resultado;
}
export async function eventoApoio(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  recurso: "bloqueio" | "espera",
  registroId: string,
  versao: number,
  acao: "criar" | "liberar" | "alterar" | "converter",
  dados: Prisma.InputJsonValue,
) {
  await tx.eventoApoioAgenda.create({
    data: { clinicaId: ator.clinicaId, atorId: ator.id, recurso, registroId, versao, acao, dados },
  });
}
export async function filtroEspera(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  acao: "ler" | "listar" | "alterar",
) {
  const escopo = await autorizar(tx, ator, "agenda", acao),
    leitura = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
  const base =
    acao === "alterar"
      ? filtroAlteracaoPrisma(escopo, "agenda")
      : filtroLeituraPrisma(escopo, "agenda");
  return {
    AND: [
      base,
      { paciente: { is: filtroLeituraPrisma(leitura, "pacienteAdministrativo") } },
      ...(escopo.proprioProfissional
        ? [{ servico: { especialidade: { in: [...escopo.especialidades] } } }]
        : []),
    ],
  } as Prisma.EntradaEsperaWhereInput;
}
export async function carregarEspera(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  id: string,
  travar = false,
) {
  z.uuid().parse(id);
  const where = { AND: [await filtroEspera(tx, ator, travar ? "alterar" : "ler"), { id }] };
  let e = await tx.entradaEspera.findFirst({ where });
  if (!e) throw ausenteApoio();
  if (travar) {
    await tx.$queryRaw`SELECT id FROM "EntradaEspera" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR UPDATE`;
    e = await tx.entradaEspera.findFirst({ where });
    if (!e) throw ausenteApoio();
  }
  return e;
}
