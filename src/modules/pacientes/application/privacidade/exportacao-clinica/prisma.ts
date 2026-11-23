import { createHash } from "node:crypto";
import { z } from "zod";
import { Prisma, type PrismaClient } from "../../../../../shared/database/generated/prisma/client";
import { autorizar } from "../../../../../shared/auth/policies/servidor";
import { predicadoSql } from "../../../../../shared/auth/policies/sql";
import { validarAcao, validarEscopo } from "../../../../../shared/auth/policies/matriz";
import { AcessoNegado } from "../../../../../shared/auth/policies/erros";
import type { ChaveiroClinico } from "../../../../../shared/crypto/campos";
import { validarConteudoPsicologia } from "../../../../prontuario/domain/psicologia/contratos";
import { validarConteudoFisio } from "../../../../prontuario/domain/fisioterapia/acompanhamento";
import { criarExportacaoClinica, type AdaptersExportacaoClinica } from "./index";

import { lerAprovacaoVigente } from "../../../../privacidade/application/aprovacao-clinica/prisma";

type Tx = Prisma.TransactionClient;
const hash = (s: string) => createHash("sha256").update(s).digest("hex");
const uuid = z.uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export class DependenciaExportacaoClinica extends Error {
  constructor(
    readonly codigo:
      "ISOLAMENTO" | "APROVACAO" | "FONTE" | "ESTRUTURA" | "PERSISTENCIA" | "CONCORRENCIA",
  ) {
    super(`Exportação clínica indisponível: ${codigo}.`);
  }
}
async function isolamento(tx: Tx) {
  const [r] = await tx.$queryRaw<
    { nivel: string }[]
  >`SELECT current_setting('transaction_isolation') AS nivel`;
  if (r?.nivel !== "serializable") throw new DependenciaExportacaoClinica("ISOLAMENTO");
}
const fonteSchema = z.object({
  id: uuid,
  clinicaId: uuid,
  pacienteId: uuid,
  autorUsuarioId: uuid,
  autorProfissionalId: uuid,
  versao: z.number().int().positive(),
  tipo: z.string(),
  estado: z.enum(["rascunho", "finalizado"]),
  adendoDeId: uuid.nullable(),
  conteudoCifrado: z.unknown(),
});
const pedidoSchema = z.object({
  id: uuid,
  clinicaId: uuid,
  pacienteId: uuid,
  versao: z.number().int().positive(),
  tipo: z.enum(["acesso", "exportacao"]),
  estado: z.enum(["em_analise", "aguardando_parecer"]),
  identidadeReferencia: z.string().refine((v) => v.trim().length > 0),
});
/** Adapters somente para a transação SERIALIZABLE do núcleo; não executam DDL. */
export function criarAdaptersPrismaExportacaoClinica(
  chaves: () => ChaveiroClinico,
): AdaptersExportacaoClinica {
  const adapters: AdaptersExportacaoClinica = {
    async pedido(tx, ator, solicitacaoId, recurso) {
      await isolamento(tx);
      uuid.parse(solicitacaoId);
      // Busca mínima anterior ao lock; nenhuma identidade/categoria é confiada ao cliente.
      const [ref] = await tx.$queryRaw<{ pacienteId: string }[]>`
        SELECT "pacienteId" FROM "SolicitacaoTitular"
        WHERE id=${solicitacaoId}::uuid AND "clinicaId"=${ator.clinicaId}::uuid`;
      if (!ref) throw new AcessoNegado();
      await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ator.clinicaId + ":" + ref.pacienteId},120005))`;
      const rows = await tx.$queryRaw<unknown[]>`
        SELECT s.id,s."clinicaId",s."pacienteId",s.versao,s.tipo,s.estado,s."identidadeReferencia"
        FROM "SolicitacaoTitular" s JOIN "Paciente" p ON p.id=s."pacienteId" AND p."clinicaId"=s."clinicaId"
        WHERE s.id=${solicitacaoId}::uuid AND s."clinicaId"=${ator.clinicaId}::uuid FOR UPDATE OF s,p`;
      const pedido = pedidoSchema.safeParse(rows[0]);
      if (!pedido.success) throw new DependenciaExportacaoClinica("APROVACAO");
      if (
        pedido.data.id !== solicitacaoId ||
        pedido.data.clinicaId !== ator.clinicaId ||
        pedido.data.pacienteId !== ref.pacienteId
      )
        throw new AcessoNegado();
      const escopo = await autorizar(tx, ator, recurso, "exportar");
      if (!escopo.profissionalId) throw new AcessoNegado();
      const fontes = await adapters.fonte(tx, { escopo, pacienteId: pedido.data.pacienteId });
      const aprovacao = await lerAprovacaoVigente(
        tx,
        pedido.data,
        escopo,
        hash(JSON.stringify(fontes.sort((a, b) => a.id.localeCompare(b.id)))),
      ).catch((erro: unknown) => {
        if (erro instanceof AcessoNegado || erro instanceof z.ZodError)
          throw new DependenciaExportacaoClinica("APROVACAO");
        throw erro;
      });
      return {
        ...pedido.data,
        clinicoAprovado: true,
        aprovacaoId: aprovacao.id,
        aprovacaoHash: aprovacao.hash,
      };
    },
    async fonte(tx, { escopo, pacienteId }) {
      await isolamento(tx);
      validarEscopo(escopo);
      validarAcao(escopo, "exportar");
      uuid.parse(pacienteId);
      if (
        !escopo.profissionalId ||
        !["registroPsicologico", "fisioterapia"].includes(escopo.recurso)
      )
        throw new AcessoNegado();
      const recurso = escopo.recurso as "registroPsicologico" | "fisioterapia";
      const tabela =
        recurso === "registroPsicologico"
          ? Prisma.raw('"RegistroPsicologico"')
          : Prisma.raw('"RegistroFisioterapia"');
      const rows = await tx.$queryRaw<unknown[]>(Prisma.sql`
        SELECT r.id,r."clinicaId",r."pacienteId",r."autorUsuarioId",r."autorProfissionalId",r.versao,
          r.tipo,r.estado,r."adendoDeId",r."conteudoCifrado"
        FROM ${tabela} r WHERE r."pacienteId"=${pacienteId}::uuid
          AND r."autorUsuarioId"=${escopo.usuarioId}::uuid AND r."autorProfissionalId"=${escopo.profissionalId}::uuid
          AND ${predicadoSql(escopo, recurso, "exportar")}
        ORDER BY r.id LIMIT 101 FOR SHARE OF r`);
      if (!rows.length || rows.length > 100) throw new DependenciaExportacaoClinica("FONTE");
      const resultado = z.array(fonteSchema).safeParse(rows);
      if (!resultado.success) throw new DependenciaExportacaoClinica("FONTE");
      const parsed = resultado.data;
      // Nenhum conteúdo é aberto antes de conferir a procedência de TODO o conjunto.
      for (const r of parsed) {
        if (
          r.clinicaId !== escopo.clinicaId ||
          r.pacienteId !== pacienteId ||
          r.autorUsuarioId !== escopo.usuarioId ||
          r.autorProfissionalId !== escopo.profissionalId
        )
          throw new AcessoNegado();
        const tipos =
          recurso === "registroPsicologico"
            ? ["registro", "adendo"]
            : ["avaliacao", "evolucao", "plano", "exercicios", "adendo"];
        if (!tipos.includes(r.tipo) || (r.tipo === "adendo") !== (r.adendoDeId !== null))
          throw new DependenciaExportacaoClinica("FONTE");
        if (
          r.adendoDeId &&
          !parsed.some(
            (p) => p.id === r.adendoDeId && p.tipo !== "adendo" && p.estado === "finalizado",
          )
        )
          throw new DependenciaExportacaoClinica("FONTE");
      }
      const chaveiro = chaves();
      return parsed.map((r) => {
        const conteudo = (() => {
          try {
            const original = chaveiro.abrir(r.conteudoCifrado, {
              clinicaId: escopo.clinicaId,
              recurso,
              registroId: r.id,
              campo: "conteudoCifrado",
            });
            // Usa schemas reais; conteúdo de outra fonte/formato ou campos adicionais falham fechados.
            const validado =
              recurso === "registroPsicologico"
                ? validarConteudoPsicologia(
                    recurso,
                    r.tipo,
                    JSON.parse(original),
                    r.estado === "finalizado",
                  )
                : validarConteudoFisio(r.tipo, JSON.parse(original), r.estado === "finalizado");
            return validado;
          } catch {
            throw new DependenciaExportacaoClinica("FONTE");
          }
        })();
        const estruturaHash = hash(
          JSON.stringify({ tipo: r.tipo, estado: r.estado, adendoDeId: r.adendoDeId }),
        );
        return {
          id: r.id,
          clinicaId: r.clinicaId,
          pacienteId: r.pacienteId,
          autorUsuarioId: r.autorUsuarioId,
          autorProfissionalId: r.autorProfissionalId,
          recurso,
          revisao: `${r.versao}:${hash(JSON.stringify(r.conteudoCifrado))}:${estruturaHash}`,
          texto: JSON.stringify({
            tipo: r.tipo,
            estado: r.estado,
            adendoDeId: r.adendoDeId,
            conteudo,
          }),
        };
      });
    },
    async guardar(tx, a) {
      await isolamento(tx);
      const pedido = await adapters.pedido(
        tx,
        { id: a.autorUsuarioId, clinicaId: a.clinicaId },
        a.solicitacaoId,
        a.recurso,
      );
      if (
        pedido.versao !== a.solicitacaoVersao ||
        pedido.pacienteId !== a.pacienteId ||
        !a.aprovacaoId ||
        pedido.aprovacaoId !== a.aprovacaoId ||
        pedido.aprovacaoHash !== a.aprovacaoHash
      )
        throw new DependenciaExportacaoClinica("APROVACAO");
      const escopo = await autorizar(
        tx,
        { id: a.autorUsuarioId, clinicaId: a.clinicaId },
        a.recurso,
        "exportar",
      );
      if (
        escopo.profissionalId !== a.autorProfissionalId ||
        a.categoria !== "clinico" ||
        a.parcial !== true
      )
        throw new AcessoNegado();
      uuid.parse(a.id);
      uuid.parse(a.correlacaoId);
      digest.parse(a.fontesHash);
      digest.parse(a.aprovacaoHash);
      z.number().int().min(1).max(100).parse(a.quantidadeFontes);
      z.number().int().min(1).max(1440).parse(a.ttlMinutos);
      z.string().trim().min(1).max(160).parse(a.politica);
      // Abrir com o AAD de destino verifica envelope real e sua vinculação; não persiste plaintext.
      const payload = JSON.parse(
        chaves().abrirExportacaoTitular(a.envelope, {
          clinicaId: a.clinicaId,
          solicitacaoId: a.solicitacaoId,
          registroId: a.id,
          recurso: "exportacaoTitular",
          campo: "conteudoCifrado",
        }),
      );
      if (
        payload.solicitacaoId !== a.solicitacaoId ||
        payload.solicitacaoVersao !== a.solicitacaoVersao ||
        payload.pacienteId !== a.pacienteId ||
        payload.autorUsuarioId !== a.autorUsuarioId ||
        payload.recurso !== a.recurso ||
        payload.categoria !== "clinico" ||
        payload.parcial !== true ||
        !Array.isArray(payload.registros) ||
        payload.registros.length !== a.quantidadeFontes
      )
        throw new AcessoNegado();
      const fontes = (await adapters.fonte(tx, { escopo, pacienteId: a.pacienteId })).sort((x, y) =>
        x.id.localeCompare(y.id),
      );
      if (
        hash(JSON.stringify(fontes)) !== a.fontesHash ||
        JSON.stringify(fontes.map((r) => ({ id: r.id, revisao: r.revisao, texto: r.texto }))) !==
          JSON.stringify(payload.registros)
      )
        throw new DependenciaExportacaoClinica("FONTE");
      const [deps] = await tx.$queryRaw<{ pronta: boolean }[]>`
        SELECT to_regclass('public."ParcelaExportacaoClinica"') IS NOT NULL
          AND to_regclass('public."EventoParcelaExportacaoClinica"') IS NOT NULL AS pronta`;
      if (!deps?.pronta) throw new DependenciaExportacaoClinica("ESTRUTURA");
      const n = await tx.$executeRaw`
        INSERT INTO "ParcelaExportacaoClinica" (id,"clinicaId","solicitacaoId","solicitacaoVersao","pacienteId",
          "autorUsuarioId","autorProfissionalId",recurso,"aprovacaoId","aprovacaoHash","correlacaoId",
          "fontesHash","quantidadeFontes","conteudoCifrado","ttlMinutos",politica,"criadoEm","expiraEm")
        SELECT ${a.id}::uuid,${a.clinicaId}::uuid,${a.solicitacaoId}::uuid,${a.solicitacaoVersao},${a.pacienteId}::uuid,
          ${a.autorUsuarioId}::uuid,${a.autorProfissionalId}::uuid,${a.recurso},${a.aprovacaoId}::uuid,
          ${a.aprovacaoHash},${a.correlacaoId}::uuid,${a.fontesHash},${a.quantidadeFontes},${JSON.stringify(a.envelope)}::jsonb,
          ${a.ttlMinutos},${a.politica},agora,agora+make_interval(mins=>${a.ttlMinutos})
        FROM (SELECT clock_timestamp() AS agora) relogio`;
      if (n !== 1) throw new DependenciaExportacaoClinica("PERSISTENCIA");
      const eventos = await tx.$executeRaw`
        INSERT INTO "EventoParcelaExportacaoClinica" ("parcelaId","clinicaId","atorId","correlacaoId",acao)
        VALUES (${a.id}::uuid,${a.clinicaId}::uuid,${a.autorUsuarioId}::uuid,${a.correlacaoId}::uuid,'preparar')`;
      if (eventos !== 1) throw new DependenciaExportacaoClinica("PERSISTENCIA");
    },
  };
  async function executar<T>(fn: () => Promise<T>): Promise<T> {
    try {
      return await fn();
    } catch (e) {
      const erro = z
        .object({
          code: z.string().optional(),
          meta: z.object({ code: z.string().optional() }).passthrough().optional(),
        })
        .passthrough()
        .safeParse(e);
      if (
        erro.success &&
        [erro.data.code, erro.data.meta?.code].some(
          (c) => c && ["42P01", "42703", "42883", "P2021", "P2022"].includes(c),
        )
      )
        throw new DependenciaExportacaoClinica("ESTRUTURA");
      if (
        erro.success &&
        [erro.data.code, erro.data.meta?.code].some((c) => c === "P2034" || c === "40001")
      )
        throw new DependenciaExportacaoClinica("CONCORRENCIA");
      throw e;
    }
  }
  return {
    pedido: (...args) => executar(() => adapters.pedido(...args)),
    fonte: (...args) => executar(() => adapters.fonte(...args)),
    guardar: (...args) => executar(() => adapters.guardar(...args)),
  };
}

/** Ponto de composição interno. Não registra rotas nem realiza entrega. */
export function criarExportacaoClinicaPrisma(
  banco: Pick<PrismaClient, "$transaction">,
  chaves: () => ChaveiroClinico,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return criarExportacaoClinica(banco, criarAdaptersPrismaExportacaoClinica(chaves), chaves, env);
}
