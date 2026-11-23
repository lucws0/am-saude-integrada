import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma } from "../../../../shared/database/generated/prisma/client";
import { carregarSujeito, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { travarRazao } from "../recebiveis";
import {
  comandoSchema,
  ConflitoLiberacao,
  projetarCiclo,
  validarTransicao,
  type EventoLiberacao,
} from "../../domain/liberacoes-recibos/ciclo";

type Banco = { $transaction<T>(fn: (tx: Prisma.TransactionClient) => Promise<T>): Promise<T> };
export async function exigirAdminLiberacoes(tx: Prisma.TransactionClient, ator: Solicitante) {
  const sujeito = await carregarSujeito(tx, ator);
  if (!sujeito.perfis.includes("admin")) throw new AcessoNegado();
}
async function historico(tx: Prisma.TransactionClient, ator: Solicitante, propostaId: string) {
  const linhas = await tx.$queryRaw<
    EventoLiberacao[]
  >`SELECT id,"propostaId",sequencia,"atorId","criadoEm",comando
    FROM "EventoLiberacaoRecibo" WHERE "clinicaId"=${ator.clinicaId}::uuid
    AND "propostaId"=${propostaId}::uuid ORDER BY sequencia LIMIT 501`;
  return linhas.map((linha) => ({ ...linha, comando: comandoSchema.parse(linha.comando) }));
}
export function criarGestaoLiberacoesRecibos(banco: Banco) {
  return {
    async consultar(ator: Solicitante, entrada: unknown) {
      return banco.$transaction(async (tx) => {
        await exigirAdminLiberacoes(tx, ator);
        const { propostaId } = z.strictObject({ propostaId: z.uuid() }).parse(entrada);
        await travarRazao(tx, ator.clinicaId);
        await exigirAdminLiberacoes(tx, ator);
        const eventos = await historico(tx, ator, propostaId);
        if (!eventos.length) throw new AcessoNegado();
        return { ...projetarCiclo(eventos), historico: eventos };
      });
    },
    async executar(ator: Solicitante, entrada: unknown) {
      return banco.$transaction(async (tx) => {
        await exigirAdminLiberacoes(tx, ator);
        const comando = comandoSchema.parse(entrada);
        await travarRazao(tx, ator.clinicaId);
        // Protege a identidade atual contra desativação durante a escrita.
        await tx.$queryRaw`SELECT id FROM "Usuario" WHERE id=${ator.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid FOR SHARE`;
        await exigirAdminLiberacoes(tx, ator);
        const pedidoHash = createHash("sha256").update(JSON.stringify(comando)).digest("hex");
        const anteriores = await tx.$queryRaw<(EventoLiberacao & { pedidoHash: string })[]>`
          SELECT * FROM "EventoLiberacaoRecibo" WHERE "clinicaId"=${ator.clinicaId}::uuid
          AND "chavePedido"=${comando.chavePedido}::uuid`;
        if (anteriores.length) {
          if (anteriores[0].pedidoHash !== pedidoHash || anteriores[0].atorId !== ator.id)
            throw new ConflitoLiberacao();
          return {
            eventoId: anteriores[0].id,
            sequencia: anteriores[0].sequencia,
            reutilizado: true,
            emissaoAutorizada: false,
            coberturaFiscal: false,
          };
        }
        const eventos = await historico(tx, ator, comando.propostaId);
        if (comando.acao !== "preparar" && !eventos.length) throw new AcessoNegado();
        if (eventos.length >= 500) throw new ConflitoLiberacao();
        validarTransicao(eventos, comando);
        if (comando.acao === "preparar") {
          const mesmaVersao = await tx.$queryRaw<{ id: string }[]>`
            SELECT id FROM "EventoLiberacaoRecibo" WHERE "clinicaId"=${ator.clinicaId}::uuid
            AND comando->>'acao'='preparar'
            AND comando->'proposta'->>'modeloId'=${comando.proposta.modeloId}
            AND comando->'proposta'->>'versaoModelo'=${String(comando.proposta.versaoModelo)} LIMIT 1`;
          if (mesmaVersao.length) throw new ConflitoLiberacao();
        }
        const id = randomUUID();
        const sequencia = eventos.length + 1;
        // O próprio evento append-only é a auditoria: ator, pedido/hash, instante e versão.
        await tx.$executeRaw`INSERT INTO "EventoLiberacaoRecibo"
          (id,"clinicaId","propostaId",sequencia,"atorId","chavePedido","pedidoHash",comando)
          VALUES (${id}::uuid,${ator.clinicaId}::uuid,${comando.propostaId}::uuid,${sequencia},
          ${ator.id}::uuid,${comando.chavePedido}::uuid,${pedidoHash},${JSON.stringify(comando)}::jsonb)`;
        return {
          eventoId: id,
          sequencia,
          reutilizado: false,
          emissaoAutorizada: false,
          coberturaFiscal: false,
        };
      });
    },
  };
}
