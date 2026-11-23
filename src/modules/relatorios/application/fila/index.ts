import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import {
  autorizar,
  carregarSujeito,
  type Solicitante,
} from "../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
import { exportarRelatorioSchema, type TipoRelatorio } from "../../domain/exportacao";
import { contaRelatoriosSchema } from "../../domain/conta";
import { criarExportacaoRelatorios } from "../exportacao";
import { chaveiroRelatorios } from "./crypto";
type Tx = Prisma.TransactionClient;
type Job = {
  id: string;
  clinicaId: string;
  atorId: string;
  tipo: TipoRelatorio;
  formato: "csv" | "pdf";
  inicio: Date;
  fim: Date;
  estado: "pendente" | "processando" | "pronto" | "falhou" | "expirado";
  criadoEm: Date;
  expiraEm: Date;
  assinatura: string;
  autorizacaoHash: string;
  token: string;
  tentativas: number;
  envelope: unknown;
  erro: string | null;
};
const recursos = {
  operacional: "relatorioOperacional",
  financeiro: "relatorioFinanceiro",
  proprio: "relatorioProprio",
} as const;
const hash = (v: unknown) => createHash("sha256").update(JSON.stringify(v)).digest("hex");
const dia = (d: Date) => d.toISOString().slice(0, 10);
function metadata(j: Job) {
  return {
    id: j.id,
    tipo: j.tipo,
    formato: j.formato,
    inicio: dia(j.inicio),
    fim: dia(j.fim),
    estado: j.estado,
    criadoEm: j.criadoEm.toISOString(),
    expiraEm: j.expiraEm.toISOString(),
    ...(j.erro ? { erro: "geracao_falhou" } : {}),
  };
}
export class ConflitoFilaRelatorios extends Error {
  constructor() {
    super("Chave já utilizada para outro pedido.");
  }
}
export class QuotaFilaRelatorios extends Error {
  constructor() {
    super("Limite de relatórios atingido. Tente mais tarde.");
  }
}
export class RelatorioIndisponivel extends Error {
  constructor() {
    super("Relatório indisponível.");
  }
}
async function permissao(tx: Tx, ator: Solicitante, tipo: TipoRelatorio) {
  const s = await carregarSujeito(tx, ator);
  const e = await autorizar(tx, ator, recursos[tipo], "exportar");
  await autorizar(tx, ator, recursos[tipo], "listar");
  if (
    tipo === "proprio" &&
    (!e.proprioProfissional || !e.profissionalId || !e.especialidades.length)
  )
    throw new AcessoNegado();
  return hash({
    id: s.usuarioId,
    clinica: s.clinicaId,
    versao: s.versaoCredenciais,
    perfis: [...s.perfis].sort(),
    profissional: e.profissionalId,
    especialidades: [...e.especialidades].sort(),
  });
}
async function admin(tx: Tx, ator: Solicitante) {
  if (!(await carregarSujeito(tx, ator)).perfis.includes("admin")) throw new AcessoNegado();
}
function conta(ator: Solicitante, expectedUserId: unknown) {
  if (contaRelatoriosSchema.parse({ expectedUserId }).expectedUserId !== ator.id.toLowerCase())
    throw new AcessoNegado();
}
async function vigente(tx: Tx, j: Job) {
  if ((await permissao(tx, { id: j.atorId, clinicaId: j.clinicaId }, j.tipo)) !== j.autorizacaoHash)
    throw new AcessoNegado();
}
async function evento(tx: Tx, j: Pick<Job, "id" | "clinicaId">, atorId: string, acao: string) {
  await tx.$executeRaw`INSERT INTO "EventoFilaRelatorio" ("jobId","clinicaId","atorId",acao) VALUES (${j.id}::uuid,${j.clinicaId}::uuid,${atorId}::uuid,${acao})`;
}
async function expirar(tx: Tx, ator: Solicitante) {
  const rows = await tx.$queryRaw<
    Job[]
  >`UPDATE "FilaRelatorio" SET estado='expirado',envelope=NULL,token=NULL,"leaseAte"=NULL,erro=NULL
    WHERE "clinicaId"=${ator.clinicaId}::uuid AND estado<>'expirado' AND "expiraEm"<=clock_timestamp() RETURNING *`;
  for (const j of rows) await evento(tx, j, ator.id, "expirar");
  return rows.length;
}
export function criarFilaRelatorios(
  banco: PrismaClient,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  const config = () => {
    const raw = env.RELATORIOS_TTL_HORAS ?? "24";
    if (!/^\d+$/.test(raw) || Number(raw) < 1 || Number(raw) > 24)
      throw new Error("TTL de relatórios inválido.");
    return { ttl: Number(raw), chaves: chaveiroRelatorios(env.RELATORIOS_KEYRING) };
  };
  return {
    async solicitar(
      ator: Solicitante,
      entrada: {
        inicio: string;
        fim: string;
        tipo: TipoRelatorio;
        formato: "csv" | "pdf";
        chave: string;
        expectedUserId: string;
      },
    ) {
      conta(ator, entrada.expectedUserId);
      const { inicio, fim, tipo, formato: formatoEntrada } = entrada;
      const d = exportarRelatorioSchema.parse({ inicio, fim, tipo, formato: formatoEntrada }),
        formato = d.formato ?? "csv";
      const chave = z
        .string()
        .regex(/^[a-zA-Z0-9_-]{1,128}$/)
        .parse(entrada.chave);
      const assinatura = hash({ ...d, formato });
      const { ttl } = config();
      return banco.$transaction(async (tx) => {
        const autorizacaoHash = await permissao(tx, ator, d.tipo);
        // Uma trava por clínica serializa quotas e idempotência, inclusive entre autores.
        await tx.$executeRaw`SELECT pg_advisory_xact_lock(hashtextextended(${ator.clinicaId},140005))`;
        await expirar(tx, ator);
        const [anterior] = await tx.$queryRaw<
          Job[]
        >`SELECT * FROM "FilaRelatorio" WHERE "clinicaId"=${ator.clinicaId}::uuid AND "atorId"=${ator.id}::uuid AND chave=${chave}`;
        if (anterior) {
          if (anterior.assinatura !== assinatura) throw new ConflitoFilaRelatorios();
          await vigente(tx, anterior);
          return metadata(anterior);
        }
        const [q] = await tx.$queryRaw<{ dono: number; clinica: number; dia: number }[]>`SELECT
          count(*) FILTER (WHERE estado IN ('pendente','processando') AND "atorId"=${ator.id}::uuid)::int dono,
          count(*) FILTER (WHERE estado IN ('pendente','processando'))::int clinica,
          count(*) FILTER (WHERE "atorId"=${ator.id}::uuid AND "criadoEm">clock_timestamp()-interval '24 hours')::int dia
          FROM "FilaRelatorio" WHERE "clinicaId"=${ator.clinicaId}::uuid`;
        if (q.dono >= 3 || q.clinica >= 50 || q.dia >= 20) throw new QuotaFilaRelatorios();
        const [j] = await tx.$queryRaw<
          Job[]
        >`INSERT INTO "FilaRelatorio" (id,"clinicaId","atorId",chave,assinatura,"autorizacaoHash",tipo,formato,inicio,fim,"expiraEm")
          VALUES (${randomUUID()}::uuid,${ator.clinicaId}::uuid,${ator.id}::uuid,${chave},${assinatura},${autorizacaoHash},${d.tipo},${formato},${d.inicio}::date,${d.fim}::date,clock_timestamp()+make_interval(hours=>${ttl})) RETURNING *`;
        await evento(tx, j, ator.id, "solicitar");
        return metadata(j);
      });
    },
    async listar(ator: Solicitante) {
      return banco.$transaction(async (tx) => {
        await carregarSujeito(tx, ator);
        const rows = await tx.$queryRaw<
          Job[]
        >`SELECT *, CASE WHEN "expiraEm"<=clock_timestamp() THEN 'expirado' ELSE estado END AS estado FROM "FilaRelatorio"
          WHERE "clinicaId"=${ator.clinicaId}::uuid AND "atorId"=${ator.id}::uuid ORDER BY "criadoEm" DESC,id LIMIT 100`;
        const itens = [];
        for (const j of rows) {
          try {
            await vigente(tx, j);
            itens.push(metadata(j));
          } catch (e) {
            if (!(e instanceof AcessoNegado)) throw e;
          }
        }
        return { itens };
      });
    },
    async baixar(
      ator: Solicitante,
      entrada: { id: string; expectedUserId: string },
      revalidar: () => Promise<void>,
    ) {
      conta(ator, entrada.expectedUserId);
      z.uuid().parse(entrada.id);
      await revalidar();
      return banco.$transaction(async (tx) => {
        const [j] = await tx.$queryRaw<
          Job[]
        >`SELECT * FROM "FilaRelatorio" WHERE id=${entrada.id}::uuid AND "clinicaId"=${ator.clinicaId}::uuid AND "atorId"=${ator.id}::uuid AND estado='pronto' AND "expiraEm">clock_timestamp() FOR UPDATE`;
        if (!j) throw new RelatorioIndisponivel();
        await vigente(tx, j);
        const conteudo = config().chaves.abrir(j.envelope, j);
        await revalidar();
        await vigente(tx, j);
        await evento(tx, j, ator.id, "baixar");
        const [valido] = await tx.$queryRaw<
          { ok: boolean }[]
        >`SELECT "expiraEm">clock_timestamp() AS ok FROM "FilaRelatorio" WHERE id=${j.id}::uuid`;
        if (!valido.ok) throw new RelatorioIndisponivel();
        return {
          conteudo,
          nomeArquivo: `relatorio-${j.tipo}-${dia(j.inicio)}-${dia(j.fim)}.${j.formato}`,
          tamanhoBytes: conteudo.length,
          formato: j.formato,
        };
      });
    },
    async processar(operador: Solicitante) {
      const { chaves } = config();
      const j = await banco.$transaction(async (tx) => {
        await admin(tx, operador);
        await expirar(tx, operador);
        const esgotados = await tx.$queryRaw<
          Job[]
        >`UPDATE "FilaRelatorio" SET estado='falhou',token=NULL,"leaseAte"=NULL,erro='geracao_falhou'
          WHERE "clinicaId"=${operador.clinicaId}::uuid AND estado='processando' AND "leaseAte"<=clock_timestamp() AND tentativas>=3 RETURNING *`;
        for (const r of esgotados) await evento(tx, r, operador.id, "falhar");
        const [r] = await tx.$queryRaw<
          Job[]
        >`WITH proximo AS (SELECT id FROM "FilaRelatorio" WHERE "clinicaId"=${operador.clinicaId}::uuid
          AND "expiraEm">clock_timestamp() AND tentativas<3 AND ((estado='pendente' AND "disponivelEm"<=clock_timestamp()) OR (estado='processando' AND "leaseAte"<=clock_timestamp()))
          ORDER BY "criadoEm",id FOR UPDATE SKIP LOCKED LIMIT 1)
          UPDATE "FilaRelatorio" f SET estado='processando',token=${randomUUID()}::uuid,"leaseAte"=clock_timestamp()+interval '60 seconds',tentativas=tentativas+1
          FROM proximo p WHERE f.id=p.id RETURNING f.*`;
        return r;
      });
      if (!j) return null;
      try {
        return await banco.$transaction(
          async (tx) => {
            await admin(tx, operador);
            await vigente(tx, j);
            // Fachada restrita: gerar reutiliza esta transação, inclusive sua auditoria.
            const fachada = {
              $transaction: (fn: (t: Tx) => Promise<unknown>) => fn(tx),
            } as unknown as PrismaClient;
            const r = await criarExportacaoRelatorios(fachada).gerar(
              { id: j.atorId, clinicaId: j.clinicaId },
              { tipo: j.tipo, formato: j.formato, inicio: dia(j.inicio), fim: dia(j.fim) },
              j.atorId,
            );
            const envelope = chaves.cifrar(Buffer.from(r.conteudo), j);
            await vigente(tx, j);
            await admin(tx, operador);
            const [pronto] = await tx.$queryRaw<
              Job[]
            >`UPDATE "FilaRelatorio" SET estado='pronto',envelope=${JSON.stringify(envelope)}::jsonb,token=NULL,"leaseAte"=NULL,erro=NULL
            WHERE id=${j.id}::uuid AND token=${j.token}::uuid AND estado='processando' AND "leaseAte">clock_timestamp() AND "expiraEm">clock_timestamp() RETURNING *`;
            if (!pronto) throw new RelatorioIndisponivel();
            await evento(tx, j, operador.id, "gerar");
            return metadata(pronto);
          },
          { timeout: 20000 },
        );
      } catch (e) {
        return banco.$transaction(async (tx) => {
          await admin(tx, operador);
          const terminal = e instanceof AcessoNegado || j.tentativas >= 3;
          const [r] = await tx.$queryRaw<
            Job[]
          >`UPDATE "FilaRelatorio" SET estado=${terminal ? "falhou" : "pendente"},token=NULL,"leaseAte"=NULL,erro='geracao_falhou',"disponivelEm"=clock_timestamp()+make_interval(secs=>${j.tentativas * 30})
            WHERE id=${j.id}::uuid AND token=${j.token}::uuid AND estado='processando' AND "leaseAte">clock_timestamp() AND "expiraEm">clock_timestamp() RETURNING *`;
          if (r) {
            await evento(tx, j, operador.id, "falhar");
            return metadata(r);
          }
          return null;
        });
      }
    },
    async limparExpirados(operador: Solicitante) {
      return banco.$transaction(async (tx) => {
        await admin(tx, operador);
        return { expirados: await expirar(tx, operador) };
      });
    },
  };
}
