import { randomUUID } from "node:crypto";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import type { Escopo, Recurso } from "../../../shared/auth/policies/matriz";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { travarRazao } from "../../financeiro/application/recebiveis";
import { dataFinanceiraNoFuso } from "../../financeiro/domain/cobrancas";
import { consultarFinanceiro, consultarOperacional } from "../infrastructure/consultas";
import { contaRelatoriosSchema } from "../domain/conta";
import { resumirFinanceiro, resumirProducao, percentual } from "../domain/dashboard";
import {
  exportarRelatorioSchema,
  serializarCsv,
  tiposRelatorio,
  type TipoRelatorio,
  LIMITE_LINHAS_CSV,
  LimiteExportacaoRelatorio,
} from "../domain/exportacao";

import { renderizarRelatorioPdf } from "./pdf";

const recursos: Record<TipoRelatorio, Recurso> = {
  operacional: "relatorioOperacional",
  financeiro: "relatorioFinanceiro",
  proprio: "relatorioProprio",
};
async function tiposAutorizados(tx: Prisma.TransactionClient, ator: Solicitante) {
  const tipos: TipoRelatorio[] = [];
  for (const tipo of tiposRelatorio) {
    try {
      await autorizar(tx, ator, recursos[tipo], "exportar");
      tipos.push(tipo);
    } catch (e) {
      if (!(e instanceof AcessoNegado)) throw e;
    }
  }
  if (!tipos.length) throw new AcessoNegado();
  return tipos;
}
async function capturar(tx: Prisma.TransactionClient, ator: Solicitante, tipo: TipoRelatorio) {
  const exportar = await autorizar(tx, ator, recursos[tipo], "exportar");
  const listar = await autorizar(tx, ator, recursos[tipo], "listar");
  if (
    tipo === "proprio" &&
    (!exportar.proprioProfissional || !exportar.profissionalId || !exportar.especialidades.length)
  )
    throw new AcessoNegado();
  return { exportar, listar };
}
function mesmoEscopo(a: Escopo, b: Escopo) {
  if (
    a.usuarioId !== b.usuarioId ||
    a.clinicaId !== b.clinicaId ||
    a.versaoCredenciais !== b.versaoCredenciais ||
    a.profissionalId !== b.profissionalId ||
    a.especialidades.join(",") !== b.especialidades.join(",")
  )
    throw new AcessoNegado();
}
export function criarExportacaoRelatorios(banco: PrismaClient) {
  return {
    contexto(ator: Solicitante) {
      return banco.$transaction(async (tx) => {
        const tipos = await tiposAutorizados(tx, ator);
        const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
          where: { id: ator.clinicaId },
          select: { fusoHorario: true },
        });
        const hoje = dataFinanceiraNoFuso(new Date(), fusoHorario);
        return {
          usuarioId: ator.id,
          tipos,
          inicio: `${hoje.slice(0, 7)}-01`,
          fim: hoje,
          fusoHorario,
        };
      });
    },
    gerar(ator: Solicitante, entrada: unknown, expectedUserId: unknown) {
      return banco.$transaction(
        async (tx) => {
          await tiposAutorizados(tx, ator);
          const conta = contaRelatoriosSchema.parse({ expectedUserId });
          if (conta.expectedUserId !== ator.id.toLowerCase()) throw new AcessoNegado();
          const d = exportarRelatorioSchema.parse(entrada);
          const original = await capturar(tx, ator, d.tipo);
          if (d.tipo === "financeiro") await travarRazao(tx, ator.clinicaId);
          const vigente = await capturar(tx, ator, d.tipo);
          mesmoEscopo(original.exportar, vigente.exportar);
          mesmoEscopo(original.listar, vigente.listar);
          if (vigente.listar.clinicaId !== ator.clinicaId) throw new AcessoNegado();
          const { fusoHorario } = await tx.clinica.findUniqueOrThrow({
            where: { id: ator.clinicaId },
            select: { fusoHorario: true },
          });
          const instante = new Date();
          const linhas: (string | number)[][] = [
            [
              "indicador",
              "valor",
              "unidade",
              "profissional_id",
              "profissional_nome",
              "inicio",
              "fim",
              "fuso",
              "escopo",
              "gerado_em",
            ],
          ];
          const escopo = d.tipo === "proprio" ? "proprio" : "clinica";
          const adicionar = (
            indicador: string,
            valor: string | number | null,
            unidade: string,
            profissionalId = "",
            nome = "",
          ) => {
            if (linhas.length > LIMITE_LINHAS_CSV) throw new LimiteExportacaoRelatorio();
            linhas.push([
              indicador,
              valor === null ? "sem_base" : valor,
              unidade,
              profissionalId,
              nome,
              d.inicio,
              d.fim,
              fusoHorario,
              escopo,
              instante.toISOString(),
            ]);
          };
          let profissionais = 0;
          if (d.tipo === "financeiro") {
            const f = resumirFinanceiro(
              await consultarFinanceiro(tx, vigente.listar, d, fusoHorario),
            );
            for (const [campo, valor] of Object.entries(f))
              adicionar(campo, "'" + valor, "centavos_texto");
          } else {
            const op = await consultarOperacional(
              tx,
              {
                operacional: d.tipo === "operacional" ? vigente.listar : null,
                financeiro: null,
                proprio: d.tipo === "proprio" ? vigente.listar : null,
              },
              ator.clinicaId,
              d,
              fusoHorario,
              instante,
            );
            const resumo = resumirProducao(op.profissionais);
            profissionais = resumo.profissionais.length;
            if (11 + profissionais * 6 > LIMITE_LINHAS_CSV) throw new LimiteExportacaoRelatorio();
            for (const campo of [
              "total",
              "compareceu",
              "faltou",
              "pendentes",
              "canceladas",
              "remarcadas",
            ] as const)
              adicionar("sessoes_" + campo, resumo[campo], "sessoes");
            adicionar("pacientes_ativos_90dias", op.pacientesAtivos, "pacientes");
            adicionar("taxa_faltas", resumo.taxaFaltas, "percentual");
            adicionar("capacidade_atual", op.ocupacao.disponiveisSegundos, "segundos");
            adicionar("ocupacao_atual", op.ocupacao.ocupadosSegundos, "segundos");
            adicionar(
              "taxa_ocupacao_atual",
              percentual(
                Math.round(op.ocupacao.ocupadosSegundos * 1000),
                Math.round(op.ocupacao.disponiveisSegundos * 1000),
              ),
              "percentual",
            );
            for (const p of resumo.profissionais)
              for (const campo of [
                "total",
                "compareceu",
                "faltou",
                "pendentes",
                "canceladas",
                "remarcadas",
              ] as const)
                adicionar("profissional_" + campo, p[campo], "sessoes", p.profissionalId, p.nome);
          }
          const formato = d.formato ?? "csv";
          const csv =
            formato === "pdf" ? await renderizarRelatorioPdf(linhas) : serializarCsv(linhas);
          // Recarrega a autorização no momento da geração/auditoria; não reaproveita permissão de página.
          const atual = await capturar(tx, ator, d.tipo);
          mesmoEscopo(vigente.exportar, atual.exportar);
          mesmoEscopo(vigente.listar, atual.listar);
          const correlacaoId = randomUUID();
          if (formato === "pdf") {
            await tx.$executeRaw`INSERT INTO "EventoExportacaoRelatorio" ("clinicaId","atorId",inicio,fim,tipo,escopo,"profissionalId","fusoHorario",linhas,profissionais,"tamanhoBytes","correlacaoId",formato) VALUES (${ator.clinicaId}::uuid,${ator.id}::uuid,${d.inicio}::date,${d.fim}::date,${d.tipo},${escopo},${d.tipo === "proprio" ? atual.exportar.profissionalId : null}::uuid,${fusoHorario},${csv.linhas},${profissionais},${csv.tamanhoBytes},${correlacaoId}::uuid,${formato})`;
          } else {
            await tx.$executeRaw`INSERT INTO "EventoExportacaoRelatorio" ("clinicaId","atorId",inicio,fim,tipo,escopo,"profissionalId","fusoHorario",linhas,profissionais,"tamanhoBytes","correlacaoId") VALUES (${ator.clinicaId}::uuid,${ator.id}::uuid,${d.inicio}::date,${d.fim}::date,${d.tipo},${escopo},${d.tipo === "proprio" ? atual.exportar.profissionalId : null}::uuid,${fusoHorario},${csv.linhas},${profissionais},${csv.tamanhoBytes},${correlacaoId}::uuid)`;
          }
          return {
            ...csv,
            correlacaoId,
            formato,
            nomeArquivo: `relatorio-${d.tipo}-${d.inicio}-${d.fim}.${formato}`,
          };
        },
        { timeout: 20000 },
      );
    },
  };
}
