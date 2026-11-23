import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../../shared/auth/policies/erros";
import { registrarEvento } from "../../../../../shared/audit/eventos";
import type { ChaveiroClinico } from "../../../../../shared/crypto/campos";
import { hashClinico } from "../../../../privacidade/application/aprovacao-clinica/prisma";
import { criarAdaptersPrismaExportacaoClinica } from "./prisma";

const uuid = z.uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
const recurso = z.enum(["registroPsicologico", "fisioterapia"]);
export const comandoBaixaClinica = z.strictObject({
  solicitacaoId: uuid,
  parcelaId: uuid,
  versao: z.number().int().positive(),
  recurso,
  usuarioEsperadoId: uuid,
  confirmarParcelaPropria: z.literal(true),
});
const parcelaSchema = z.object({
  id: uuid,
  clinicaId: uuid,
  solicitacaoId: uuid,
  solicitacaoVersao: z.number().int().positive(),
  pacienteId: uuid,
  autorUsuarioId: uuid,
  autorProfissionalId: uuid,
  recurso,
  aprovacaoId: uuid,
  aprovacaoHash: digest,
  fontesHash: digest,
  quantidadeFontes: z.number().int().min(1).max(100),
  correlacaoId: uuid,
  valida: z.literal(true),
  disponivel: z.literal(true),
  auditada: z.literal(true),
});
const payloadSchema = z.strictObject({
  versao: z.literal(1),
  categoria: z.literal("clinico"),
  parcial: z.literal(true),
  solicitacaoId: uuid,
  solicitacaoVersao: z.number().int().positive(),
  pacienteId: uuid,
  autorUsuarioId: uuid,
  recurso,
  registros: z
    .array(
      z.strictObject({
        id: uuid,
        revisao: z.string().min(1).max(160),
        texto: z.string().max(200_000),
      }),
    )
    .min(1)
    .max(100),
});
export class BaixaClinicaIndisponivel extends Error {
  constructor() {
    super("Parcela clínica indisponível para baixa.");
  }
}

/** Baixa privada pelo autor, de uso único. O chamador fornece revalidação real da sessão.
 * Nenhum byte sai do caso de uso antes de o commit concluir; não confirma entrega ao titular.
 */
export function criarDownloadParcelaClinicaPrisma(
  banco: Pick<PrismaClient, "$transaction">,
  chaves: () => ChaveiroClinico,
  revalidarSessao: () => Promise<void>,
) {
  const adapters = criarAdaptersPrismaExportacaoClinica(chaves);
  return {
    async baixar(ator: Solicitante, entrada: unknown): Promise<{ texto: string; arquivo: string }> {
      const d = comandoBaixaClinica.parse(entrada);
      if (d.usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      return banco.$transaction(
        async (tx) => {
          await revalidarSessao();
          let escopo = await autorizar(tx, ator, d.recurso, "exportar");
          if (!escopo.profissionalId) throw new AcessoNegado();
          const pedido = await adapters.pedido(tx, ator, d.solicitacaoId, d.recurso);
          if (pedido.versao !== d.versao) throw new BaixaClinicaIndisponivel();
          // Sem cifra no SELECT de autorização. Não há busca por ID isolado nem fallback admin.
          const [row] = await tx.$queryRaw<unknown[]>`
          SELECT p.id,p."clinicaId",p."solicitacaoId",p."solicitacaoVersao",p."pacienteId",
            p."autorUsuarioId",p."autorProfissionalId",p.recurso,p."aprovacaoId",p."aprovacaoHash",
            p."fontesHash",p."quantidadeFontes",p."correlacaoId",p."expiraEm">clock_timestamp() valida,
            NOT EXISTS(SELECT 1 FROM "BaixaParcelaExportacaoClinica" b WHERE b."parcelaId"=p.id) disponivel,
            EXISTS(SELECT 1 FROM "EventoParcelaExportacaoClinica" e WHERE e."parcelaId"=p.id
              AND e."clinicaId"=p."clinicaId" AND e."atorId"=p."autorUsuarioId"
              AND e."correlacaoId"=p."correlacaoId" AND e.acao='preparar') auditada
          FROM "ParcelaExportacaoClinica" p WHERE p.id=${d.parcelaId}::uuid AND p."clinicaId"=${ator.clinicaId}::uuid
            AND p."solicitacaoId"=${d.solicitacaoId}::uuid AND p."autorUsuarioId"=${ator.id}::uuid
            AND p."autorProfissionalId"=${escopo.profissionalId}::uuid AND p.recurso=${d.recurso} FOR UPDATE OF p`;
          const parsed = parcelaSchema.safeParse(row);
          if (!parsed.success) throw new BaixaClinicaIndisponivel();
          const p = parsed.data;
          if (
            p.id !== d.parcelaId ||
            p.clinicaId !== ator.clinicaId ||
            p.solicitacaoId !== pedido.id ||
            p.solicitacaoVersao !== d.versao ||
            p.pacienteId !== pedido.pacienteId ||
            p.autorUsuarioId !== ator.id ||
            p.autorProfissionalId !== escopo.profissionalId ||
            p.recurso !== d.recurso ||
            p.aprovacaoId !== pedido.aprovacaoId ||
            p.aprovacaoHash !== pedido.aprovacaoHash
          )
            throw new BaixaClinicaIndisponivel();
          const fontes = (await adapters.fonte(tx, { escopo, pacienteId: p.pacienteId })).sort(
            (a, b) => a.id.localeCompare(b.id),
          );
          if (fontes.length !== p.quantidadeFontes || hashClinico(fontes) !== p.fontesHash)
            throw new BaixaClinicaIndisponivel();
          const correlacao = randomUUID();
          for (const r of fontes) await registrarEvento(tx, escopo, r.id, correlacao);
          const [cifrada] = await tx.$queryRaw<{ conteudoCifrado: unknown }[]>`
          SELECT "conteudoCifrado" FROM "ParcelaExportacaoClinica" WHERE id=${p.id}::uuid
            AND "clinicaId"=${ator.clinicaId}::uuid AND "autorUsuarioId"=${ator.id}::uuid
            AND "autorProfissionalId"=${escopo.profissionalId}::uuid`;
          let texto: string;
          try {
            texto = chaves().abrirExportacaoTitular(cifrada?.conteudoCifrado, {
              clinicaId: ator.clinicaId,
              solicitacaoId: pedido.id,
              registroId: p.id,
              recurso: "exportacaoTitular",
              campo: "conteudoCifrado",
            });
            const payload = payloadSchema.parse(JSON.parse(texto));
            if (
              payload.solicitacaoId !== pedido.id ||
              payload.solicitacaoVersao !== p.solicitacaoVersao ||
              payload.pacienteId !== p.pacienteId ||
              payload.autorUsuarioId !== ator.id ||
              payload.recurso !== p.recurso ||
              JSON.stringify(payload.registros) !==
                JSON.stringify(
                  fontes.map((r) => ({ id: r.id, revisao: r.revisao, texto: r.texto })),
                )
            )
              throw new BaixaClinicaIndisponivel();
            texto = JSON.stringify(payload);
          } catch {
            throw new BaixaClinicaIndisponivel();
          }
          const revalidar = async () => {
            await revalidarSessao();
            escopo = await autorizar(tx, ator, d.recurso, "exportar");
            if (
              escopo.profissionalId !== p.autorProfissionalId ||
              hashClinico(await adapters.pedido(tx, ator, d.solicitacaoId, d.recurso)) !==
                hashClinico(pedido) ||
              hashClinico(
                (await adapters.fonte(tx, { escopo, pacienteId: p.pacienteId })).sort((a, b) =>
                  a.id.localeCompare(b.id),
                ),
              ) !== p.fontesHash
            )
              throw new BaixaClinicaIndisponivel();
          };
          await revalidar();
          const n = await tx.$executeRaw`
          INSERT INTO "BaixaParcelaExportacaoClinica" ("parcelaId","clinicaId","atorId","autorProfissionalId","preparacaoCorrelacaoId","correlacaoId")
          SELECT id,"clinicaId","autorUsuarioId","autorProfissionalId","correlacaoId",${correlacao}::uuid
          FROM "ParcelaExportacaoClinica" WHERE id=${p.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid
            AND "autorUsuarioId"=${ator.id}::uuid AND "autorProfissionalId"=${escopo.profissionalId}::uuid
            AND "expiraEm">clock_timestamp()
            AND NOT EXISTS(SELECT 1 FROM "BaixaParcelaExportacaoClinica" WHERE "parcelaId"=${p.id}::uuid)`;
          if (n !== 1) throw new BaixaClinicaIndisponivel();
          const auditados = await tx.$executeRaw`
          INSERT INTO "AuditoriaBaixaParcelaClinica" ("parcelaId","clinicaId","atorId","correlacaoId")
          VALUES (${p.id}::uuid,${ator.clinicaId}::uuid,${ator.id}::uuid,${correlacao}::uuid)`;
          if (auditados !== 1) throw new BaixaClinicaIndisponivel();
          await revalidar();
          // O trigger diferido também confere TTL/contexto/auditoria no commit.
          const [atual] = await tx.$queryRaw<{ valida: boolean }[]>`
          SELECT "expiraEm">clock_timestamp() valida FROM "ParcelaExportacaoClinica"
          WHERE id=${p.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid AND "autorUsuarioId"=${ator.id}::uuid`;
          if (!atual?.valida) throw new BaixaClinicaIndisponivel();
          return { texto, arquivo: `parcela-clinica-${p.id}.json` };
        },
        { isolationLevel: "Serializable", timeout: 20_000 },
      );
    },
  };
}
