import { randomUUID } from "node:crypto";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import { filtroLeituraPrisma } from "../../../shared/auth/policies/filtros";
import { predicadoSql } from "../../../shared/auth/policies/sql";
import type { Escopo } from "../../../shared/auth/policies/matriz";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { registrarEvento } from "../../../shared/audit/eventos";
import type { criarServicoAnexos } from "../../../shared/storage/anexos";
import { StorageIndisponivel } from "../../../shared/storage/s3";
import { PacienteNaoEncontrado, normalizarNome } from "../domain/paciente";
import {
  consultaAnexosSchema,
  consultaHistoricoSchema,
  CLASSIFICACOES_ANEXO,
  TITULOS_HISTORICO,
  codigosDaBuscaHistorico,
  type ClassificacaoAnexo,
} from "../domain/arquivos-historico";
const tabelas: Record<ClassificacaoAnexo, string> = {
  notaPrivada: "NotaPrivada",
  registroPsicologico: "RegistroPsicologico",
  fisioterapia: "RegistroFisioterapia",
};
async function pacienteAutorizado(tx: Prisma.TransactionClient, ator: Solicitante, id: string) {
  z.uuid().parse(id);
  const escopo = await autorizar(tx, ator, "pacienteAdministrativo", "ler");
  const p = await tx.paciente.findFirst({
    where: filtroLeituraPrisma(escopo, "pacienteAdministrativo", {
      id,
    }) as Prisma.PacienteWhereInput,
    select: { id: true, clinica: { select: { fusoHorario: true } } },
  });
  if (!p) throw new PacienteNaoEncontrado();
  return { escopo, fusoHorario: p.clinica.fusoHorario };
}
async function escoposAnexo(tx: Prisma.TransactionClient, ator: Solicitante) {
  const permitidos: { classificacao: ClassificacaoAnexo; escopo: Escopo }[] = [];
  for (const classificacao of Object.keys(CLASSIFICACOES_ANEXO) as ClassificacaoAnexo[]) {
    try {
      permitidos.push({ classificacao, escopo: await autorizar(tx, ator, classificacao, "ler") });
    } catch (e) {
      if (!(e instanceof AcessoNegado)) throw e;
    }
  }
  return permitidos;
}
/** Só consulta tabelas clínicas realmente instaladas; não cria prontuários de demonstração. */
async function partesAnexos(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  pacienteId: string,
  escopos: Awaited<ReturnType<typeof escoposAnexo>>,
) {
  const partes: Prisma.Sql[] = [];
  for (const { classificacao, escopo } of escopos) {
    const nome = `public."${tabelas[classificacao]}"`;
    const [existe] = await tx.$queryRaw<
      { existe: boolean }[]
    >`SELECT to_regclass(${nome}) IS NOT NULL AS existe`;
    if (!existe.existe) continue;
    const tabela = Prisma.raw(`public."${tabelas[classificacao]}"`);
    partes.push(
      Prisma.sql`SELECT a.id, a.recurso AS classificacao, a."registroId", a.mime, a.tamanho, a.estado, a."criadoEm" FROM "AnexoPrivado" a JOIN ${tabela} r ON r.id = a."registroId" WHERE a."clinicaId" = ${ator.clinicaId}::uuid AND a.recurso = ${classificacao} AND r."pacienteId" = ${pacienteId}::uuid AND ${predicadoSql(escopo, classificacao, "ler")}`,
    );
  }
  return partes;
}
type AnexoLinha = {
  id: string;
  classificacao: ClassificacaoAnexo;
  registroId: string;
  mime: string;
  tamanho: number;
  estado: string;
  criadoEm: Date;
};
type Fonte = "cadastro" | "agenda" | "financeiro";
type HistoricoLinha = {
  id: string;
  origem: Fonte;
  codigo: keyof typeof TITULOS_HISTORICO;
  ocorridoEm: Date;
  referenciaId: string | null;
};
const nomeAnexo = (a: { id: string; mime: string }) =>
  `anexo-${a.id}.${a.mime === "application/pdf" ? "pdf" : a.mime === "image/png" ? "png" : "jpg"}`;
type ServicoDownload = Pick<ReturnType<typeof criarServicoAnexos>, "baixar">;
export function criarConsultaArquivosHistorico(
  banco: PrismaClient,
  obterDownload?: () => Promise<ServicoDownload>,
) {
  return {
    async anexos(ator: Solicitante, pacienteId: string, entrada: unknown = {}) {
      const params = consultaAnexosSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const { fusoHorario } = await pacienteAutorizado(tx, ator, pacienteId);
        const permitidos = await escoposAnexo(tx, ator);
        if (
          params.classificacao &&
          !permitidos.some((p) => p.classificacao === params.classificacao)
        )
          throw new AcessoNegado();
        const filtrados = params.classificacao
          ? permitidos.filter((p) => p.classificacao === params.classificacao)
          : permitidos;
        const partes = await partesAnexos(tx, ator, pacienteId, filtrados);
        const classificacoes = permitidos.map((p) => p.classificacao);
        if (!partes.length) {
          if (params.depois) throw new PacienteNaoEncontrado();
          return { itens: [], depois: null, classificacoes, fusoHorario };
        }
        const consulta = Prisma.join(partes, " UNION ALL ");
        let filtro = Prisma.sql`true`;
        if (params.depois) {
          const [c] = await tx.$queryRaw<AnexoLinha[]>(
            Prisma.sql`SELECT * FROM (${consulta}) a WHERE a.id = ${params.depois}::uuid`,
          );
          if (!c) throw new PacienteNaoEncontrado();
          // Comparar o timestamp no PostgreSQL preserva microssegundos perdidos no Date do JS.
          filtro = Prisma.sql`(a."criadoEm", a.id) < (SELECT cursor."criadoEm", cursor.id FROM (${consulta}) cursor WHERE cursor.id = ${params.depois}::uuid)`;
        }
        const linhas = await tx.$queryRaw<AnexoLinha[]>(
          Prisma.sql`SELECT * FROM (${consulta}) a WHERE ${filtro} ORDER BY a."criadoEm" DESC, a.id DESC LIMIT 21`,
        );
        const exibidos = linhas.slice(0, 20);
        const correlacaoId = randomUUID();
        for (const a of exibidos) {
          const escopo = filtrados.find((p) => p.classificacao === a.classificacao)!.escopo;
          await registrarEvento(tx, escopo, a.registroId, correlacaoId, a.id);
        }
        // Nenhum ID de registro clínico, autor, hash ou chave do bucket chega à lista.
        return {
          itens: exibidos.map((a) => ({
            id: a.id,
            nome: nomeAnexo(a),
            classificacao: a.classificacao,
            mime: a.mime,
            tamanho: a.tamanho,
            estado: a.estado,
            criadoEm: a.criadoEm.toISOString(),
          })),
          depois: linhas.length > 20 ? exibidos[19].id : null,
          classificacoes,
          fusoHorario,
        };
      });
    },
    async baixar(ator: Solicitante, pacienteId: string, anexoId: string) {
      z.uuid().parse(anexoId);
      const conferir = () =>
        banco.$transaction(async (tx) => {
          await pacienteAutorizado(tx, ator, pacienteId);
          const partes = await partesAnexos(tx, ator, pacienteId, await escoposAnexo(tx, ator));
          if (!partes.length) throw new AcessoNegado();
          const [a] = await tx.$queryRaw<AnexoLinha[]>(
            Prisma.sql`SELECT * FROM (${Prisma.join(partes, " UNION ALL ")}) a WHERE a.id = ${anexoId}::uuid AND a.estado = 'disponivel'`,
          );
          if (!a) throw new AcessoNegado();
          return a;
        });
      const a = await conferir();
      if (!obterDownload) throw new StorageIndisponivel();
      // Provedor/chaveiro são construídos somente após autorização, nunca para requisição negada.
      const servico = await obterDownload();
      const resultado = await servico.baixar(
        { ator, recurso: a.classificacao, registroId: a.registroId, correlacaoId: randomUUID() },
        a.id,
      );
      await conferir();
      return resultado;
    },
    async historico(ator: Solicitante, pacienteId: string, entrada: unknown = {}) {
      const params = consultaHistoricoSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        const { escopo, fusoHorario } = await pacienteAutorizado(tx, ator, pacienteId);
        const fontes: Fonte[] = ["agenda"];
        const partes: Prisma.Sql[] = [];
        if (!escopo.vinculo) {
          fontes.unshift("cadastro");
          partes.push(
            Prisma.sql`SELECT e.id, 'cadastro'::text AS origem, e.acao AS codigo, e."ocorridoEm", NULL::uuid AS "referenciaId" FROM "EventoCadastroPaciente" e JOIN "Paciente" p ON p.id = e."pacienteId" WHERE p.id = ${pacienteId}::uuid AND p."clinicaId" = ${ator.clinicaId}::uuid`,
          );
        }
        try {
          await autorizar(tx, ator, "financeiro", "ler");
          fontes.push("financeiro");
        } catch (e) {
          if (!(e instanceof AcessoNegado)) throw e;
        }
        if (params.fonte && !fontes.includes(params.fonte)) throw new AcessoNegado();
        // Profissionais recebem somente eventos de sua própria agenda; vínculos atuais já foram exigidos.
        const profissional = escopo.vinculo
          ? Prisma.sql`AND e."profissionalId" = ${escopo.profissionalId}::uuid`
          : Prisma.empty;
        partes.push(
          Prisma.sql`SELECT e.id, e.origem, e.codigo, e."ocorridoEm", e."referenciaId" FROM "EventoHistoricoPaciente" e WHERE e."pacienteId" = ${pacienteId}::uuid AND e."clinicaId" = ${ator.clinicaId}::uuid AND ((e.origem = 'agenda' ${profissional}) ${fontes.includes("financeiro") ? Prisma.sql`OR e.origem = 'financeiro'` : Prisma.empty})`,
        );
        const consulta = Prisma.join(partes, " UNION ALL ");
        const filtrosBusca: Prisma.Sql[] = [];
        if (params.fonte) filtrosBusca.push(Prisma.sql`e.origem = ${params.fonte}`);
        if (params.busca) {
          const termo = normalizarNome(params.busca);
          const codigos = codigosDaBuscaHistorico(params.busca);
          const origens = fontes.filter((fonte) =>
            normalizarNome(
              { cadastro: "Cadastro", agenda: "Agenda", financeiro: "Financeiro" }[fonte],
            ).includes(termo),
          );
          const correspondencias: Prisma.Sql[] = [];
          if (codigos.length)
            correspondencias.push(Prisma.sql`e.codigo IN (${Prisma.join(codigos)})`);
          if (origens.length)
            correspondencias.push(Prisma.sql`e.origem IN (${Prisma.join(origens)})`);
          filtrosBusca.push(
            correspondencias.length
              ? Prisma.sql`(${Prisma.join(correspondencias, " OR ")})`
              : Prisma.sql`false`,
          );
        }
        const consultaFiltrada = Prisma.sql`SELECT * FROM (${consulta}) e WHERE ${filtrosBusca.length ? Prisma.join(filtrosBusca, " AND ") : Prisma.sql`true`}`;
        let filtro = Prisma.sql`true`;
        if (params.depois) {
          const [c] = await tx.$queryRaw<HistoricoLinha[]>(
            Prisma.sql`SELECT * FROM (${consultaFiltrada}) e WHERE e.id = ${params.depois}::uuid AND e.origem = ${params.origem}`,
          );
          if (!c) throw new PacienteNaoEncontrado();
          filtro = Prisma.sql`(e."ocorridoEm", e.origem, e.id) < (SELECT cursor."ocorridoEm", cursor.origem, cursor.id FROM (${consultaFiltrada}) cursor WHERE cursor.id = ${params.depois}::uuid AND cursor.origem = ${params.origem})`;
        }
        const linhas = await tx.$queryRaw<HistoricoLinha[]>(
          Prisma.sql`SELECT * FROM (${consultaFiltrada}) e WHERE ${filtro} ORDER BY e."ocorridoEm" DESC, e.origem DESC, e.id DESC LIMIT 21`,
        );
        const exibidos = linhas.slice(0, 20),
          ultimo = exibidos.at(-1);
        const agenda = await autorizar(tx, ator, "agenda", "ler");
        const whereSessoes = filtroLeituraPrisma(agenda, "agenda", {
          pacienteId,
        }) as Prisma.SessaoWhereInput;
        const referencias = exibidos
          .filter((e) => e.origem === "agenda" && e.referenciaId)
          .map((e) => e.referenciaId!);
        const sessoes = await tx.sessao.findMany({
          where: { AND: [whereSessoes, { id: { in: referencias } }] },
          select: {
            id: true,
            inicio: true,
            fim: true,
            status: true,
            remarcadaDe: { select: { id: true, inicio: true } },
            substituta: { select: { id: true, inicio: true } },
          },
        });
        const porId = new Map(
          sessoes.map((v) => [
            v.id,
            {
              id: v.id,
              inicio: v.inicio.toISOString(),
              fim: v.fim.toISOString(),
              status: v.status,
              original: v.remarcadaDe
                ? { id: v.remarcadaDe.id, inicio: v.remarcadaDe.inicio.toISOString() }
                : null,
              substituta: v.substituta
                ? { id: v.substituta.id, inicio: v.substituta.inicio.toISOString() }
                : null,
            },
          ]),
        );
        const estados = await tx.sessao.groupBy({
          by: ["status"],
          where: whereSessoes,
          _count: { _all: true },
        });
        const contar = (status: string) =>
          estados.find((e) => e.status === status)?._count._all ?? 0;
        return {
          resumoSessoes: {
            comparecimentos: contar("compareceu"),
            faltas: contar("faltou"),
            abertas: contar("agendado") + contar("confirmado"),
          },
          itens: exibidos.map((e) => ({
            id: e.id,
            origem: e.origem,
            titulo: TITULOS_HISTORICO[e.codigo] ?? "Evento administrativo registrado",
            ocorridoEm: e.ocorridoEm.toISOString(),
            sessao:
              e.origem === "agenda" && e.referenciaId ? (porId.get(e.referenciaId) ?? null) : null,
          })),
          depois:
            linhas.length > 20 && ultimo ? { depois: ultimo.id, origem: ultimo.origem } : null,
          fontes,
          fusoHorario,
        };
      });
    },
  };
}
export type ListaAnexosPaciente = Awaited<
  ReturnType<ReturnType<typeof criarConsultaArquivosHistorico>["anexos"]>
>;
export type HistoricoPaciente = Awaited<
  ReturnType<ReturnType<typeof criarConsultaArquivosHistorico>["historico"]>
>;
