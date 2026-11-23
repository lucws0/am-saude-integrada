import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { registrarEvento } from "../../../../shared/audit/eventos";
import { carregarChaveiro } from "../../../../shared/crypto/campos";
import { criarAdaptersPrismaExportacaoClinica } from "../../../pacientes/application/privacidade/exportacao-clinica/prisma";
import { lerPedido, hashClinico, ultimoEvento } from "../aprovacao-clinica/prisma";
export const recursoClinico = z.enum(["registroPsicologico", "fisioterapia"]);
export function criarConsultasClinicas(
  banco: Pick<PrismaClient, "$transaction">,
  revalidar: () => Promise<void>,
  chaves: typeof carregarChaveiro = carregarChaveiro,
) {
  return {
    async listar(ator: Solicitante, recurso: z.infer<typeof recursoClinico>) {
      return banco.$transaction(
        async (tx) => {
          await revalidar();
          const e = await autorizar(tx, ator, recurso, "exportar");
          if (!e.profissionalId) throw new AcessoNegado();
          const pedidos = await tx.$queryRaw<{ id: string; pacienteNome: string }[]>`
          SELECT s.id,s."pacienteId",s.versao,s.tipo,s.estado,pc.nome AS "pacienteNome" FROM "SolicitacaoTitular" s JOIN "Paciente" pc ON pc.id=s."pacienteId" AND pc."clinicaId"=s."clinicaId"
          WHERE s."clinicaId"=${ator.clinicaId}::uuid AND s.tipo IN ('acesso','exportacao')
          AND s.estado IN ('em_analise','aguardando_parecer')
          AND EXISTS(SELECT 1 FROM "VinculoAssistencial" v WHERE v."clinicaId"=s."clinicaId"
          AND v."pacienteId"=s."pacienteId" AND v."profissionalId"=${e.profissionalId}::uuid
          AND v.ativo AND v.finalidade='assistencia' AND v."iniciaEm"<=clock_timestamp()
          AND (v."encerraEm" IS NULL OR v."encerraEm">clock_timestamp())) ORDER BY s.id LIMIT 101`;
          const ids = pedidos.slice(0, 100).map((p) => p.id);
          const parcelas = await tx.$queryRaw<unknown[]>`
          SELECT p.id,p."solicitacaoId",p."solicitacaoVersao",p.recurso,p."quantidadeFontes",
          EXISTS(SELECT 1 FROM "BaixaParcelaExportacaoClinica" b WHERE b."parcelaId"=p.id) AS baixada
          FROM "ParcelaExportacaoClinica" p WHERE p."clinicaId"=${ator.clinicaId}::uuid
          AND p."autorUsuarioId"=${ator.id}::uuid AND p."autorProfissionalId"=${e.profissionalId}::uuid
          AND p.recurso=${recurso} AND p."solicitacaoId"=ANY(${ids}::uuid[]) ORDER BY p.id LIMIT 101`;
          const aprovacoes = await tx.$queryRaw<unknown[]>`
          SELECT DISTINCT ON (a."solicitacaoId") a.id,a."solicitacaoId",a."solicitacaoVersao",a.acao
          FROM "AprovacaoClinicaAutor" a JOIN "SolicitacaoTitular" s ON s.id=a."solicitacaoId"
          WHERE a."clinicaId"=${ator.clinicaId}::uuid AND a."autorUsuarioId"=${ator.id}::uuid
          AND a."autorProfissionalId"=${e.profissionalId}::uuid AND a.recurso=${recurso}
          AND a."solicitacaoId"=ANY(${ids}::uuid[]) AND a."solicitacaoVersao"=s.versao
          AND EXISTS(SELECT 1 FROM "AuditoriaAprovacaoClinica" t WHERE t."eventoId"=a.id AND t.hash=a.hash)
          ORDER BY a."solicitacaoId",a.ordem DESC LIMIT 100`;
          await revalidar();
          return {
            pedidos: pedidos.slice(0, 100),
            parcelas: parcelas.slice(0, 100),
            aprovacoes,
            hasMore: pedidos.length > 100 || parcelas.length > 100,
          };
        },
        { isolationLevel: "Serializable" },
      );
    },
    async conferir(ator: Solicitante, entrada: unknown) {
      const c = z
        .strictObject({
          solicitacaoId: z.uuid(),
          versao: z.number().int().positive(),
          recurso: recursoClinico,
        })
        .parse(entrada);
      return banco.$transaction(
        async (tx) => {
          await revalidar();
          const escopo = await autorizar(tx, ator, c.recurso, "exportar");
          const p = await lerPedido(tx, ator, c.solicitacaoId);
          if (p.versao !== c.versao) throw new AcessoNegado();
          const registros = await criarAdaptersPrismaExportacaoClinica(chaves).fonte(tx, {
            escopo,
            pacienteId: p.pacienteId,
          });
          registros.sort((a, b) => a.id.localeCompare(b.id));
          const correlacao = randomUUID();
          const leitura = await autorizar(tx, ator, c.recurso, "ler");
          for (const r of registros) await registrarEvento(tx, leitura, r.id, correlacao);
          const evento = await ultimoEvento(tx, p, escopo);
          await revalidar();
          return {
            fontesHash: hashClinico(registros),
            registros: registros.map(({ id, revisao, texto }) => ({ id, revisao, texto })),
            aprovacao: evento ? { id: evento.id, acao: evento.acao } : null,
          };
        },
        { isolationLevel: "Serializable" },
      );
    },
  };
}
