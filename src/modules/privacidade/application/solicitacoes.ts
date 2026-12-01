import { createHash, randomUUID } from "node:crypto";
import {
  exportarTrilhaContatos,
  importarTrilhaContatos,
  lerOrigemDescarte,
} from "./trilha-contatos";
import {
  exportarTrilhaEliminacao,
  importarTrilhaEliminacao,
  lerOrigemEliminacao,
} from "./trilha-eliminacao";
import {
  hashConjuntoDescarte,
  tombstoneDescarteObjetosSchema,
  type PendenciaDescarteObjetos,
  type RelatorioDescarteObjetos,
  type TombstoneDescarteObjetos,
} from "./descarte-objetos";
import {
  anonimizarCategoria,
  anonimizarIdentidade,
  IDENTIDADE_ANONIMIZADA,
} from "./anonimizacao-administrativa";
import type { Prisma, PrismaClient } from "../../../shared/database/generated/prisma/client";
import type { Solicitante } from "../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../shared/auth/policies/erros";
import { carregarChaveiro, type ChaveiroClinico } from "../../../shared/crypto/campos";
import { reservarEnvelope } from "../../../shared/crypto/persistencia";
import { exigirAdminPrivacidade } from "../infrastructure/acesso";
import {
  comandoSchema,
  consultaSchema,
  downloadSchema,
  configuracaoExportacao,
  avaliarDryRun,
  ConflitoPrivacidade,
} from "../domain/solicitacoes";
type Tx = Prisma.TransactionClient;
type Sol = {
  id: string;
  clinicaId: string;
  pacienteId: string;
  tipo: string;
  estado: string;
  versao: number;
  identidadeReferencia: string | null;
  criadoEm: Date;
};
type Analise = {
  categoria: string;
  decisao: string;
  exportacaoAprovada: boolean;
  politicaReferencia: string;
  fundamentoReferencia: string;
};
type Bloqueio = { categoria: string; estado: string; versao: number };
const publico = (s: Sol) => ({
  id: s.id,
  pacienteId: s.pacienteId,
  tipo: s.tipo,
  estado: s.estado,
  versao: s.versao,
  identidadeVerificada: !!s.identidadeReferencia,
  criadoEm: s.criadoEm.toISOString(),
});
async function paciente(tx: Tx, ator: Solicitante, pacienteId: string) {
  await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ator.clinicaId + ":" + pacienteId},120005))`;
  await exigirAdminPrivacidade(tx, ator);
  if (
    !(await tx.paciente.findFirst({
      where: { id: pacienteId, clinicaId: ator.clinicaId },
      select: { id: true },
    }))
  )
    throw new AcessoNegado();
}
async function obter(tx: Tx, ator: Solicitante, id: string) {
  const [s] = await tx.$queryRaw<
    Sol[]
  >`SELECT * FROM "SolicitacaoTitular" WHERE id=${id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
  if (!s) throw new AcessoNegado();
  return s;
}
async function contexto(tx: Tx, s: Sol) {
  const analises = await tx.$queryRaw<
    Analise[]
  >`SELECT DISTINCT ON (categoria) categoria,decisao,"exportacaoAprovada","politicaReferencia","fundamentoReferencia" FROM "AnaliseRetencaoCategoria" WHERE "solicitacaoId"=${s.id}::uuid ORDER BY categoria,"criadoEm" DESC,id DESC`;
  const bloqueios = await tx.$queryRaw<
    Bloqueio[]
  >`SELECT DISTINCT ON (categoria) categoria,estado,versao FROM "BloqueioLegalTitular" WHERE "clinicaId"=${s.clinicaId}::uuid AND "pacienteId"=${s.pacienteId}::uuid ORDER BY categoria,versao DESC`;
  return { analises, bloqueios };
}
async function registrar(
  tx: Tx,
  ator: Solicitante,
  s: Sol,
  cmd: string,
  chave: string,
  hash: string,
  acao: string,
  resultado: unknown,
) {
  await exigirAdminPrivacidade(tx, ator);
  await tx.$executeRaw`INSERT INTO "ComandoTitular"(id,"clinicaId","solicitacaoId","atorId","chavePedido","pedidoHash",acao,resultado) VALUES(${cmd}::uuid,${ator.clinicaId}::uuid,${s.id}::uuid,${ator.id}::uuid,${chave}::uuid,${hash},${acao},${JSON.stringify(resultado)}::jsonb)`;
  await tx.$executeRaw`INSERT INTO "EventoSolicitacaoTitular"("clinicaId","solicitacaoId","comandoId","atorId",acao,versao) VALUES(${ator.clinicaId}::uuid,${s.id}::uuid,${cmd}::uuid,${ator.id}::uuid,${acao},${s.versao})`;
}
async function revisar(
  tx: Tx,
  s: Sol,
  cmd: string,
  estado = s.estado,
  identidade = s.identidadeReferencia,
) {
  const [atual] = await tx.$queryRaw<
    Sol[]
  >`UPDATE "SolicitacaoTitular" SET versao=versao+1,estado=${estado},"identidadeReferencia"=${identidade},"ultimoComandoId"=${cmd}::uuid,"atualizadoEm"=clock_timestamp() WHERE id=${s.id}::uuid RETURNING *`;
  return atual;
}
async function executarCategoria(
  tx: Tx,
  ator: Solicitante,
  s: Sol,
  categoria: string,
  aprovado: boolean,
): Promise<Record<string, unknown>> {
  // Anonimização administrativa: identificadores estruturados são substituídos por
  // marcadores fixos. `anexos` continua com o descarte existente (objetos S3/quarentena).
  if (s.tipo === "anonimizacao" && categoria !== "anexos") {
    const anonimizado = await anonimizarCategoria(
      tx,
      s.clinicaId,
      s.pacienteId,
      categoria,
      ator.id,
    );
    if (anonimizado) return anonimizado;
  }
  switch (categoria) {
    case "cadastro": {
      // Retenção administrativa suportada: arquiva o cadastro, preservando a cadeia clínica/imutável.
      const n =
        await tx.$executeRaw`UPDATE "Paciente" SET "situacao"='arquivado', "arquivadoEm"=clock_timestamp(), "arquivadoPorId"=${ator.id}::uuid WHERE id=${s.pacienteId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid AND "situacao"='ativo'`;
      if (n !== 1) throw new ConflitoPrivacidade("PACIENTE_INELIGIVEL");
      return { operacao: "arquivo", categoria, situacao: "arquivado" };
    }
    case "contatos": {
      // RETURNING registra exatamente as linhas eliminadas, sem nomes ou contatos na trilha.
      const removidos = await tx.$queryRaw<{ id: string }[]>`
        DELETE FROM "ContatoPaciente" WHERE "pacienteId"=${s.pacienteId}::uuid RETURNING id`;
      return {
        operacao: "contatos_removidos",
        categoria,
        removidos: removidos.length,
        formatoDescarte: 1,
        contatosRemovidosIds: removidos.map((r) => r.id).sort(),
      };
    }
    case "clinico":
    case "nota_privada":
    case "financeiro":
    case "anexos":
    case "backups":
    case "representacao": {
      if (!aprovado) {
        // Sem aprovação do escopo de descarte: apenas preservação.
        return {
          operacao: "preservacao",
          categoria,
          motivo: "registro_finalizado_imutavel_ou_nao_habilitado",
        };
      }
      // Execução destrutiva aprovada (pós-T-7.1): elimina conteúdo elegível;
      // obrigações financeiras permanecem preservadas (fora do escopo desta execução).
      const eliminado = await tx.$queryRaw<{ id: string }[]>`
        DELETE FROM "AnexoPrivado" WHERE "clinicaId"=${s.clinicaId}::uuid AND "registroId"=${s.pacienteId}::uuid RETURNING id
      `;
      return {
        operacao: "eliminado",
        categoria,
        eliminados: eliminado.length,
        formatoDescarte: 1,
        anexosRemovidosIds: eliminado.map((r) => r.id).sort(),
        preservacaoObrigacoesFinanceiras: categoria === "financeiro" ? false : true,
      };
    }
    default:
      throw new ConflitoPrivacidade("CATEGORIA_INEXISTENTE");
  }
}
async function reaplicarContatos(tx: Tx, s: Sol, comandoOrigemId: string) {
  const registro = await lerOrigemDescarte(tx, s, comandoOrigemId);
  const removidos = await tx.contatoPaciente.deleteMany({
    where: { pacienteId: s.pacienteId, id: { in: registro.contatosRemovidosIds } },
  });
  return {
    operacao: "contatos_reaplicados",
    categoria: "contatos",
    comandoOrigemId,
    previstos: registro.removidos,
    removidos: removidos.count,
  };
}
async function reaplicarEliminacao(tx: Tx, s: Sol, comandoOrigemId: string, categoria: string) {
  const registro = await lerOrigemEliminacao(tx, s, comandoOrigemId);
  if (registro.categoria !== categoria)
    throw new ConflitoPrivacidade("TRILHA_ELIMINACAO_INDISPONIVEL");
  const removidos = await tx.anexoPrivado.deleteMany({
    where: {
      clinicaId: s.clinicaId,
      registroId: s.pacienteId,
      id: { in: registro.anexosRemovidosIds },
    },
  });
  return {
    operacao: "eliminacao_reaplicada",
    categoria: registro.categoria,
    comandoOrigemId,
    previstos: registro.eliminados,
    removidos: removidos.count,
    // A reaplicação também precisa remover objetos reintroduzidos pelo restore.
    anexosRemovidosIds: registro.anexosRemovidosIds,
  };
}
/** Auditoria do descarte de objetos em comando próprio, após o commit da eliminação. */
async function registrarDescarteObjetos(
  banco: PrismaClient,
  ator: Solicitante,
  tombstone: TombstoneDescarteObjetos,
  relatorio: RelatorioDescarteObjetos | PendenciaDescarteObjetos,
) {
  await banco.$transaction(async (tx) => {
    const [s] = await tx.$queryRaw<
      Sol[]
    >`SELECT * FROM "SolicitacaoTitular" WHERE id=${tombstone.solicitacaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
    if (!s) throw new AcessoNegado();
    await registrar(
      tx,
      ator,
      s,
      randomUUID(),
      randomUUID(),
      createHash("sha256").update(JSON.stringify(relatorio)).digest("hex"),
      "descarte_objetos",
      relatorio,
    );
  });
}
/** Só eliminação e reaplicação têm objetos a descartar; importação de trilha não executa. */
function tombstoneDoResultado(resultado: unknown, clinicaId: string) {
  if (!resultado || typeof resultado !== "object") return undefined;
  const r = resultado as Record<string, unknown>;
  if (
    (r.operacao !== "eliminado" && r.operacao !== "eliminacao_reaplicada") ||
    typeof r.id !== "string" ||
    !Array.isArray(r.anexosRemovidosIds) ||
    r.anexosRemovidosIds.length === 0 ||
    r.descarteObjetos !== undefined
  )
    return undefined;
  const t = tombstoneDescarteObjetosSchema.safeParse({
    clinicaId,
    solicitacaoId: r.id,
    anexosRemovidosIds: r.anexosRemovidosIds,
  });
  return t.success ? t.data : undefined;
}
export function criarGestaoSolicitacoes(
  banco: PrismaClient,
  chaves: () => ChaveiroClinico = carregarChaveiro,
  env: Readonly<Record<string, string | undefined>> = process.env,
  revalidar: () => Promise<void> = async () => {},
  descarteObjetos?: (entrada: TombstoneDescarteObjetos) => Promise<RelatorioDescarteObjetos>,
) {
  return {
    listar: (ator: Solicitante) =>
      banco.$transaction(async (tx) => {
        await exigirAdminPrivacidade(tx, ator);
        const linhas = await tx.$queryRaw<
          Sol[]
        >`SELECT * FROM "SolicitacaoTitular" WHERE "clinicaId"=${ator.clinicaId}::uuid ORDER BY "criadoEm" DESC,id DESC LIMIT 50`;
        return { itens: linhas.map(publico), limite: 50 };
      }),
    consultar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(async (tx) => {
        await exigirAdminPrivacidade(tx, ator);
        const { id } = consultaSchema.parse(entrada);
        let s = await obter(tx, ator, id);
        await paciente(tx, ator, s.pacienteId);
        s = await obter(tx, ator, id);
        const c = await contexto(tx, s);
        const exportacoes = await tx.$queryRaw<
          {
            id: string;
            destinatarioUsuarioId: string;
            expiraEm: Date;
            revogadoEm: Date | null;
            baixadoEm: Date | null;
            solicitacaoVersao: number;
          }[]
        >`SELECT id,"destinatarioUsuarioId","expiraEm","revogadoEm","baixadoEm","solicitacaoVersao" FROM "ExportacaoTitular" WHERE "solicitacaoId"=${id}::uuid ORDER BY "criadoEm" DESC LIMIT 20`;
        const historico = await tx.$queryRaw<
          { acao: string; versao: number; criadoEm: Date; fundamentoReferencia: string | null }[]
        >`SELECT e.acao,e.versao,e."criadoEm",c.resultado->>'fundamentoReferencia' AS "fundamentoReferencia" FROM "EventoSolicitacaoTitular" e JOIN "ComandoTitular" c ON c.id=e."comandoId" WHERE e."solicitacaoId"=${id}::uuid ORDER BY e."criadoEm" DESC LIMIT 50`;
        return {
          ...publico(s),
          ...c,
          exportacoes: exportacoes.map((e) => ({
            ...e,
            expiraEm: e.expiraEm.toISOString(),
            revogadoEm: e.revogadoEm?.toISOString() ?? null,
            baixadoEm: e.baixadoEm?.toISOString() ?? null,
          })),
          historico: historico.map((h) => ({ ...h, criadoEm: h.criadoEm.toISOString() })),
          dryRun: avaliarDryRun(c.analises, c.bloqueios),
        };
      }),
    executar: async (ator: Solicitante, entrada: unknown) => {
      const resposta = await banco.$transaction(
        async (tx) => {
          await exigirAdminPrivacidade(tx, ator);
          const d = comandoSchema.parse(entrada),
            hash = createHash("sha256").update(JSON.stringify(d)).digest("hex");
          // Serializa replay por ator/chave antes de qualquer leitura do comando.
          await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ator.clinicaId + ator.id + d.chavePedido},120006))`;
          await exigirAdminPrivacidade(tx, ator);
          const [replay] = await tx.$queryRaw<
            { pedidoHash: string; resultado: Prisma.JsonValue }[]
          >`SELECT "pedidoHash",resultado FROM "ComandoTitular" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "atorId"=${ator.id}::uuid AND "chavePedido"=${d.chavePedido}::uuid`;
          if (replay) {
            if (replay.pedidoHash !== hash) throw new ConflitoPrivacidade("PEDIDO_DIVERGENTE");
            return { resultado: replay.resultado, reutilizado: true };
          }
          await revalidar();
          const cmd = randomUUID();
          let s: Sol;
          if (d.acao === "criar") {
            await paciente(tx, ator, d.pacienteId);
            const [nova] = await tx.$queryRaw<
              Sol[]
            >`INSERT INTO "SolicitacaoTitular"("clinicaId","pacienteId",tipo,"ultimoComandoId","autorId") VALUES(${ator.clinicaId}::uuid,${d.pacienteId}::uuid,${d.tipo},${cmd}::uuid,${ator.id}::uuid) RETURNING *`;
            s = nova;
          } else {
            s = await obter(tx, ator, d.id);
            await paciente(tx, ator, s.pacienteId);
            s = await obter(tx, ator, d.id);
            if (s.versao !== d.versao) throw new ConflitoPrivacidade("VERSAO");
            if (
              ["indeferida", "cancelada"].includes(s.estado) &&
              d.acao !== "dry_run" &&
              d.acao !== "exportar_trilha_contatos" &&
              d.acao !== "revogar_exportacao"
            )
              throw new ConflitoPrivacidade("ENCERRADA");
          }
          let extra: Record<string, unknown> = {};
          if (d.acao === "verificar")
            s = await revisar(tx, s, cmd, "em_analise", d.identidadeReferencia);
          if (d.acao === "estado") {
            if (s.estado === "recebida" && d.estado !== "cancelada")
              throw new ConflitoPrivacidade("TRANSICAO");
            if (
              ["pronta_para_entrega", "entregue"].includes(s.estado) &&
              d.estado === "aguardando_parecer"
            )
              throw new ConflitoPrivacidade("TRANSICAO");
            s = await revisar(tx, s, cmd, d.estado);
            extra = { fundamentoReferencia: d.fundamentoReferencia };
          }
          if (d.acao === "analisar") {
            if (!s.identidadeReferencia) throw new ConflitoPrivacidade("IDENTIDADE");
            if (
              d.exportacaoAprovada &&
              (!["cadastro", "contatos", "representacao"].includes(d.categoria) ||
                ["pendente", "nao_aplicavel"].includes(d.decisao))
            )
              throw new ConflitoPrivacidade("ESCOPO");
            s = await revisar(tx, s, cmd, "em_analise");
            await tx.$executeRaw`INSERT INTO "AnaliseRetencaoCategoria"("clinicaId","solicitacaoId","comandoId",categoria,decisao,"exportacaoAprovada","politicaReferencia","fundamentoReferencia") VALUES(${ator.clinicaId}::uuid,${s.id}::uuid,${cmd}::uuid,${d.categoria},${d.decisao},${d.exportacaoAprovada},${d.politicaReferencia},${d.fundamentoReferencia})`;
          }
          if (d.acao === "bloquear") {
            const { bloqueios } = await contexto(tx, s),
              ultima = bloqueios.find((b) => b.categoria === d.categoria);
            if (d.estado === "revogado" && ultima?.estado !== "ativo")
              throw new ConflitoPrivacidade("BLOQUEIO");
            s = await revisar(tx, s, cmd);
            await tx.$executeRaw`INSERT INTO "BloqueioLegalTitular"("clinicaId","pacienteId","solicitacaoId","comandoId",categoria,versao,estado,"fundamentoReferencia") VALUES(${ator.clinicaId}::uuid,${s.pacienteId}::uuid,${s.id}::uuid,${cmd}::uuid,${d.categoria},${(ultima?.versao ?? 0) + 1},${d.estado},${d.fundamentoReferencia})`;
          }
          if (d.acao === "exportar") {
            if (!["acesso", "exportacao"].includes(s.tipo) || !s.identidadeReferencia)
              throw new ConflitoPrivacidade("IDENTIDADE_OU_TIPO");
            const { analises } = await contexto(tx, s);
            if (
              d.categorias.some(
                (c) =>
                  !analises.some(
                    (a) =>
                      a.categoria === c &&
                      a.exportacaoAprovada &&
                      !["pendente", "nao_aplicavel"].includes(a.decisao),
                  ),
              )
            )
              throw new ConflitoPrivacidade("ANALISE");
            const config = configuracaoExportacao(env),
              id = randomUUID();
            const cadastro = d.categorias.includes("cadastro")
              ? await tx.paciente.findUniqueOrThrow({
                  where: { id: s.pacienteId },
                  select: { nome: true, nomeSocial: true, nascimento: true, documento: true },
                })
              : null;
            const contatoPrincipal = d.categorias.includes("contatos")
              ? await tx.paciente.findUniqueOrThrow({
                  where: { id: s.pacienteId },
                  select: { telefone: true, email: true },
                })
              : null;
            const contatos = d.categorias.includes("contatos")
              ? await tx.contatoPaciente.findMany({
                  where: { pacienteId: s.pacienteId, ativo: true },
                  select: {
                    nome: true,
                    parentesco: true,
                    telefone: true,
                    email: true,
                    emergencia: true,
                  },
                  take: 101,
                })
              : [];
            const responsaveis = d.categorias.includes("representacao")
              ? await tx.responsavelPaciente.findMany({
                  where: { pacienteId: s.pacienteId, ativo: true },
                  select: {
                    nome: true,
                    parentesco: true,
                    tipo: true,
                    verificadoEm: true,
                    validadeAte: true,
                  },
                  take: 101,
                })
              : [];
            if (contatos.length > 100 || responsaveis.length > 100)
              throw new ConflitoPrivacidade("LIMITE_EXPORTACAO");
            const dadosPaciente = {
              id: s.pacienteId,
              ...(cadastro
                ? {
                    nome: cadastro.nome,
                    nomeSocial: cadastro.nomeSocial,
                    nascimento: cadastro.nascimento.toISOString().slice(0, 10),
                    documento: cadastro.documento,
                  }
                : {}),
              ...(contatoPrincipal
                ? { telefone: contatoPrincipal.telefone, email: contatoPrincipal.email }
                : {}),
            };
            const texto = JSON.stringify({
              formato: 1,
              escopo: "administrativo_parcial_sem_conteudo_clinico",
              solicitacaoId: s.id,
              categorias: d.categorias,
              paciente: dadosPaciente,
              ...(d.categorias.includes("contatos") ? { contatos } : {}),
              ...(d.categorias.includes("representacao") ? { responsaveis } : {}),
              pendencias: ["preparacao_clinica_por_autor_nao_incluida"],
              politicaExpiracao: config.politica,
            });
            const chaveiro = chaves(),
              envelope = await reservarEnvelope(
                tx,
                chaveiro,
                chaveiro.cifrarExportacaoTitular(texto, {
                  clinicaId: ator.clinicaId,
                  recurso: "exportacaoTitular",
                  solicitacaoId: s.id,
                  registroId: id,
                  campo: "conteudoCifrado",
                }),
              );
            s = await revisar(tx, s, cmd, "pronta_para_entrega");
            const [e] = await tx.$queryRaw<
              { expiraEm: Date }[]
            >`INSERT INTO "ExportacaoTitular"(id,"clinicaId","solicitacaoId","comandoId","destinatarioUsuarioId","solicitacaoVersao",categorias,"conteudoCifrado","expiraEm") VALUES(${id}::uuid,${ator.clinicaId}::uuid,${s.id}::uuid,${cmd}::uuid,${ator.id}::uuid,${s.versao},${JSON.stringify(d.categorias)}::jsonb,${JSON.stringify(envelope)}::jsonb,clock_timestamp()+make_interval(mins=>${config.minutos})) RETURNING "expiraEm"`;
            extra = {
              exportacaoId: id,
              expiraEm: e.expiraEm.toISOString(),
              escopo: "administrativo_parcial_sem_conteudo_clinico",
            };
          }
          if (d.acao === "revogar_exportacao") {
            const n =
              await tx.$executeRaw`UPDATE "ExportacaoTitular" SET "revogadoEm"=clock_timestamp() WHERE id=${d.exportacaoId}::uuid AND "solicitacaoId"=${s.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid AND "revogadoEm" IS NULL`;
            if (!n) throw new ConflitoPrivacidade("EXPORTACAO_INDISPONIVEL");
            s = await revisar(tx, s, cmd);
            extra = { exportacaoId: d.exportacaoId };
          }
          if (d.acao === "exportar_trilha_contatos") {
            extra = {
              trilha: await exportarTrilhaContatos(tx, s, d.comandoOrigemId, cmd, chaves()),
            };
          }
          if (d.acao === "exportar_trilha_eliminacao") {
            extra = {
              trilha: await exportarTrilhaEliminacao(
                tx,
                s,
                d.comandoOrigemId,
                cmd,
                d.categoria,
                chaves(),
              ),
            };
          }
          if (
            d.acao === "executar" ||
            d.acao === "reaplicar_contatos" ||
            d.acao === "reaplicar_eliminacao" ||
            d.acao === "importar_trilha_contatos" ||
            d.acao === "importar_trilha_eliminacao"
          ) {
            if (s.tipo !== "exclusao" && s.tipo !== "anonimizacao")
              throw new ConflitoPrivacidade("TIPO");
            if (!s.identidadeReferencia) throw new ConflitoPrivacidade("IDENTIDADE");
            const contextoAtual = await contexto(tx, s);
            const analise = contextoAtual.analises.find((a) => a.categoria === d.categoria);
            if (!analise || analise.decisao !== "elegivel")
              throw new ConflitoPrivacidade("DECISAO_INELIGIVEL");
            const bloqueado = contextoAtual.bloqueios.some(
              (b) =>
                b.estado === "ativo" && (b.categoria === d.categoria || b.categoria === "todas"),
            );
            if (bloqueado) throw new ConflitoPrivacidade("BLOQUEIO_ATIVO");
            if (d.acao === "executar") {
              const executados = await tx.$queryRaw<{ id: string }[]>`
              SELECT id FROM "ComandoTitular"
              WHERE "solicitacaoId"=${s.id}::uuid AND "acao" IN ('executar','importar_trilha_contatos','importar_trilha_eliminacao')
                AND (resultado->>'categoria'=${d.categoria} OR resultado->>'categoria' IS NULL)`;
              if (executados.length > 0) throw new ConflitoPrivacidade("EXECUCAO_DUPLICADA");
            }
            await revalidar();
            const resultado =
              d.acao === "importar_trilha_contatos"
                ? importarTrilhaContatos(s, d.trilha, chaves())
                : d.acao === "importar_trilha_eliminacao"
                  ? importarTrilhaEliminacao(s, d.trilha, chaves())
                  : d.acao === "reaplicar_contatos"
                    ? await reaplicarContatos(tx, s, d.comandoOrigemId)
                    : d.acao === "reaplicar_eliminacao"
                      ? await reaplicarEliminacao(tx, s, d.comandoOrigemId, d.categoria)
                      : await executarCategoria(tx, ator, s, d.categoria, d.acao === "executar");
            let identidade: { jaAnonimizado: boolean; versao?: number } | undefined;
            // A identidade é limpa somente depois que o cadastro foi anonimizado com
            // sucesso. O comando é `verificar`, exigido pela trigger de auditoria.
            if (s.tipo === "anonimizacao" && d.acao === "executar" && d.categoria === "cadastro") {
              identidade = await anonimizarIdentidade(tx, s.id, ator);
              s = await obter(tx, ator, s.id);
            }
            extra = {
              ...resultado,
              ...(identidade
                ? { identidade: { ...identidade, marcador: IDENTIDADE_ANONIMIZADA } }
                : {}),
              categoria: d.categoria,
              ...(d.acao === "executar" ||
              d.acao === "importar_trilha_contatos" ||
              d.acao === "importar_trilha_eliminacao"
                ? { comandoDescarteId: cmd }
                : {}),
            };
          }
          if (d.acao === "dry_run") {
            const c = await contexto(tx, s);
            extra = avaliarDryRun(c.analises, c.bloqueios);
          }
          const resultado = { ...publico(s), ...extra };
          await revalidar();
          await registrar(tx, ator, s, cmd, d.chavePedido, hash, d.acao, resultado);
          return { resultado, reutilizado: false };
        },
        { timeout: 20000 },
      );
      // I/O de storage fora da transação: a eliminação e o tombstone já estão confirmados.
      const tombstone = tombstoneDoResultado(resposta.resultado, ator.clinicaId);
      if (!tombstone || !descarteObjetos) return resposta;
      const hashConjunto = hashConjuntoDescarte(tombstone.anexosRemovidosIds);
      const [jaAuditado] = await banco.$queryRaw<{ id: string }[]>`
        SELECT id FROM "ComandoTitular"
        WHERE "solicitacaoId"=${tombstone.solicitacaoId}::uuid AND acao='descarte_objetos'
          AND resultado->>'hashConjunto'=${hashConjunto} LIMIT 1`;
      if (jaAuditado) return resposta;
      let relatorio: RelatorioDescarteObjetos | PendenciaDescarteObjetos;
      try {
        relatorio = await descarteObjetos(tombstone);
      } catch {
        // A eliminação já foi confirmada; a falha vira pendência auditada e a reaplicação
        // remove os objetos órfãos sem reverter a decisão clínica.
        relatorio = {
          formato: 1,
          escopo: "objetos_privados",
          solicitacaoId: tombstone.solicitacaoId,
          previstos: tombstone.anexosRemovidosIds.length,
          pendente: true,
        };
      }
      await revalidar();
      await registrarDescarteObjetos(banco, ator, tombstone, relatorio);
      return {
        ...resposta,
        resultado: {
          ...(resposta.resultado as Record<string, unknown>),
          descarteObjetos: relatorio,
        },
      };
    },
    baixar: (ator: Solicitante, entrada: unknown) =>
      banco.$transaction(
        async (tx) => {
          await exigirAdminPrivacidade(tx, ator);
          const d = downloadSchema.parse(entrada);
          let s = await obter(tx, ator, d.id);
          await paciente(tx, ator, s.pacienteId);
          s = await obter(tx, ator, d.id);
          const [e] = await tx.$queryRaw<
            {
              id: string;
              conteudoCifrado: Prisma.JsonValue;
              destinatarioUsuarioId: string;
              solicitacaoVersao: number;
              valida: boolean;
            }[]
          >`SELECT id,"conteudoCifrado","destinatarioUsuarioId","solicitacaoVersao",("expiraEm">clock_timestamp() AND "revogadoEm" IS NULL AND "baixadoEm" IS NULL) valida FROM "ExportacaoTitular" WHERE id=${d.exportacaoId}::uuid AND "solicitacaoId"=${s.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
          if (!e || e.destinatarioUsuarioId !== ator.id) throw new AcessoNegado();
          if (
            !e.valida ||
            e.solicitacaoVersao !== s.versao ||
            s.estado !== "pronta_para_entrega" ||
            !s.identidadeReferencia
          )
            throw new ConflitoPrivacidade("EXPORTACAO_INDISPONIVEL");
          await revalidar();
          const texto = chaves().abrirExportacaoTitular(e.conteudoCifrado, {
            clinicaId: ator.clinicaId,
            recurso: "exportacaoTitular",
            solicitacaoId: s.id,
            registroId: e.id,
            campo: "conteudoCifrado",
          });
          await exigirAdminPrivacidade(tx, ator);
          const cmd = randomUUID();
          const n =
            await tx.$executeRaw`UPDATE "ExportacaoTitular" SET "baixadoEm"=clock_timestamp() WHERE id=${e.id}::uuid AND "expiraEm">clock_timestamp() AND "revogadoEm" IS NULL AND "baixadoEm" IS NULL`;
          if (n !== 1) throw new ConflitoPrivacidade("EXPORTACAO_INDISPONIVEL");
          s = await revisar(tx, s, cmd, "entregue");
          await revalidar();
          await registrar(
            tx,
            ator,
            s,
            cmd,
            randomUUID(),
            createHash("sha256")
              .update(e.id + cmd)
              .digest("hex"),
            "baixar",
            { id: s.id, exportacaoId: e.id, versao: s.versao },
          );
          return { texto, arquivo: `exportacao-administrativa-${e.id}.json` };
        },
        { timeout: 20000 },
      ),
  };
}
