import { z } from "zod";
import { Prisma, type PrismaClient } from "../database/generated/prisma/client";
import { autorizar, type Solicitante } from "../auth/policies/servidor";
import { predicadoSql } from "../auth/policies/sql";
import { AcessoNegado } from "../auth/policies/erros";
import { negarAcessoClinico } from "../audit/eventos";
import { registrarEvento } from "../audit/eventos";
import { contextoSchema, type ChaveiroClinico, type ContextoClinico } from "./campos";
import { cifrarPersistente } from "./persistencia";

const tabelas = Object.freeze({
  notaPrivada: "NotaPrivada",
  registroPsicologico: "RegistroPsicologico",
  fisioterapia: "RegistroFisioterapia",
});
type Pedido = {
  ator: Solicitante;
  recurso: ContextoClinico["recurso"];
  registroId: string;
  correlacaoId: string;
};
function contexto(p: Pedido) {
  z.uuid().parse(p.correlacaoId);
  return contextoSchema.parse({
    clinicaId: p.ator.clinicaId,
    recurso: p.recurso,
    registroId: p.registroId,
    campo: "conteudoCifrado",
  });
}
export class VersaoClinicaDesatualizada extends Error {
  constructor() {
    super("O registro foi alterado. Atualize antes de tentar novamente.");
  }
}
/** Entrada interna dos futuros casos de uso; sem rota pública e sem logs de conteúdo. */
export function criarProtecaoClinica(
  banco: Pick<PrismaClient, "$transaction">,
  chaves: ChaveiroClinico,
) {
  return {
    async ler(pedido: Pedido, acao: "ler" | "exportar" = "ler") {
      const c = contexto(pedido);
      if (acao !== "ler" && acao !== "exportar") throw new AcessoNegado();
      // A Promise só resolve depois de COMMIT, inclusive em falha de conexão no commit.
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, pedido.ator, pedido.recurso, acao);
        const linhas = await tx.$queryRaw<{ conteudoCifrado: unknown; versao: number }[]>(
          Prisma.sql`SELECT r."conteudoCifrado", r.versao FROM ${Prisma.raw('"' + tabelas[c.recurso] + '"')} r WHERE r.id = ${c.registroId}::uuid AND ${predicadoSql(escopo, c.recurso, acao)}`,
        );
        if (!linhas[0]) return null;
        const texto = chaves.abrir(linhas[0].conteudoCifrado, c);
        await registrarEvento(tx, escopo, c.registroId, pedido.correlacaoId);
        return { texto, versao: linhas[0].versao };
      });
    },
    async editar(pedido: Pedido, texto: string, versao: number) {
      const c = contexto(pedido);
      z.number().int().positive().max(2_147_483_646).parse(versao);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, pedido.ator, pedido.recurso, "alterar");
        const tabela = Prisma.raw('"' + tabelas[c.recurso] + '"');
        const filtro = predicadoSql(escopo, c.recurso, "alterar");
        const alvo = await tx.$queryRaw<{ versao: number }[]>(
          Prisma.sql`SELECT r.versao FROM ${tabela} r WHERE r.id = ${c.registroId}::uuid AND ${filtro} FOR UPDATE`,
        );
        if (!alvo[0])
          await negarAcessoClinico({
            clinicaId: c.clinicaId,
            atorId: pedido.ator.id,
            recurso: c.recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
            acaoTentada: "alterar",
            registroId: c.registroId,
          });
        if (alvo[0].versao !== versao) throw new VersaoClinicaDesatualizada();
        const envelope = await cifrarPersistente(tx, chaves, texto, c);
        const alterados = await tx.$executeRaw(
          Prisma.sql`UPDATE ${tabela} r SET "conteudoCifrado" = ${JSON.stringify(envelope)}::jsonb, versao = versao + 1 WHERE r.id = ${c.registroId}::uuid AND r.versao = ${versao} AND ${filtro}`,
        );
        if (alterados !== 1)
          await negarAcessoClinico({
            clinicaId: c.clinicaId,
            atorId: pedido.ator.id,
            recurso: c.recurso as "notaPrivada" | "registroPsicologico" | "fisioterapia",
            acaoTentada: "alterar",
            registroId: c.registroId,
          });
        await registrarEvento(tx, escopo, c.registroId, pedido.correlacaoId);
        return { versao: versao + 1 };
      });
    },
  };
}
