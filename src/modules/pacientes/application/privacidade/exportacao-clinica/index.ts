import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../../shared/auth/policies/servidor";
import type { Escopo } from "../../../../../shared/auth/policies/matriz";
import { AcessoNegado } from "../../../../../shared/auth/policies/erros";
import { registrarEvento } from "../../../../../shared/audit/eventos";
import type { ChaveiroClinico, EnvelopeClinico } from "../../../../../shared/crypto/campos";
import { reservarEnvelope } from "../../../../../shared/crypto/persistencia";
import { configuracaoExportacao } from "../../../../privacidade/domain/solicitacoes";

const id = z.uuid();
const recurso = z.enum(["registroPsicologico", "fisioterapia"]);
const comando = z.strictObject({
  solicitacaoId: id,
  versao: z.number().int().positive(),
  recurso,
  categorias: z.tuple([z.literal("clinico")]),
});
const pedidoSchema = z.strictObject({
  id,
  clinicaId: id,
  pacienteId: id,
  versao: z.number().int().positive(),
  tipo: z.enum(["acesso", "exportacao"]),
  estado: z.enum(["em_analise", "aguardando_parecer"]),
  identidadeReferencia: z.string().refine((v) => v.trim().length > 0),
  clinicoAprovado: z.literal(true),
  aprovacaoId: id.optional(),
  aprovacaoHash: z
    .string()
    .regex(/^[a-f0-9]{64}$/)
    .optional(),
});
// O adapter entrega DTO explícito, nunca uma entidade Prisma ou NotaPrivada.
const registroSchema = z.strictObject({
  id,
  clinicaId: id,
  pacienteId: id,
  autorUsuarioId: id,
  autorProfissionalId: id,
  recurso,
  revisao: z.string().min(1).max(160),
  texto: z.string().max(200_000),
});
const parcelaSchema = z.array(registroSchema).min(1).max(100);
type Tx = Prisma.TransactionClient;
export type PedidoClinico = z.infer<typeof pedidoSchema>;
export type RegistroExportavel = z.infer<typeof registroSchema>;
export type ContextoFonte = Readonly<{ escopo: Escopo; pacienteId: string }>;
export type MetadadosClinicos = Readonly<{
  id: string;
  solicitacaoId: string;
  solicitacaoVersao: number;
  estado: "preparada";
  categoria: "clinico";
  parcial: true;
}>;
export interface AdaptersExportacaoClinica {
  /** Bloqueia paciente/pedido/análises e relê identidade/aprovação no banco, sem cache. */
  pedido(
    tx: Tx,
    ator: Solicitante,
    solicitacaoId: string,
    recurso: "registroPsicologico" | "fisioterapia",
  ): Promise<PedidoClinico>;
  /** Aplica predicadoSql(escopo, recurso, 'exportar'), autoria adicional e locks das fontes. */
  fonte(tx: Tx, contexto: ContextoFonte): Promise<RegistroExportavel[]>;
  /** INSERT privado na MESMA transação; não publica nem envia eventos externos. */
  guardar(
    tx: Tx,
    artefato: {
      id: string;
      clinicaId: string;
      solicitacaoId: string;
      solicitacaoVersao: number;
      autorUsuarioId: string;
      autorProfissionalId: string;
      pacienteId: string;
      recurso: z.infer<typeof recurso>;
      categoria: "clinico";
      parcial: true;
      aprovacaoId?: string;
      aprovacaoHash?: string;
      correlacaoId: string;
      fontesHash: string;
      quantidadeFontes: number;
      envelope: EnvelopeClinico;
      ttlMinutos: number;
      politica: string;
    },
  ): Promise<void>;
}
const hash = (valor: unknown) => createHash("sha256").update(JSON.stringify(valor)).digest("hex");

/** Sem adapter implícito: nenhum caminho administrativo de download é reutilizado. */
export function criarExportacaoClinica(
  banco: Pick<PrismaClient, "$transaction">,
  adapters: AdaptersExportacaoClinica,
  chaves: () => ChaveiroClinico,
  env: Readonly<Record<string, string | undefined>> = process.env,
) {
  return {
    async gerar(ator: Solicitante, entrada: unknown): Promise<MetadadosClinicos> {
      const d = comando.parse(entrada);
      const config = configuracaoExportacao(env);
      return banco.$transaction(
        async (tx) => {
          let escopo = await autorizar(tx, ator, d.recurso, "exportar");
          const obterPedido = async () => {
            const p = pedidoSchema.parse(
              await adapters.pedido(tx, ator, d.solicitacaoId, d.recurso),
            );
            if (p.id !== d.solicitacaoId || p.clinicaId !== ator.clinicaId || p.versao !== d.versao)
              throw new AcessoNegado();
            return p;
          };
          const p = await obterPedido();
          const obterFonte = async () => {
            const rows = parcelaSchema.parse(
              await adapters.fonte(tx, { escopo, pacienteId: p.pacienteId }),
            );
            if (new Set(rows.map((r) => r.id)).size !== rows.length) throw new AcessoNegado();
            for (const r of rows)
              if (
                r.clinicaId !== ator.clinicaId ||
                r.pacienteId !== p.pacienteId ||
                r.autorUsuarioId !== ator.id ||
                r.autorProfissionalId !== escopo.profissionalId ||
                r.recurso !== d.recurso
              )
                throw new AcessoNegado();
            return rows.sort((a, b) => a.id.localeCompare(b.id));
          };
          const rows = await obterFonte();
          const assinatura = hash(rows);
          const exportacaoId = randomUUID();
          const correlacaoId = randomUUID();
          // Auditoria obrigatória de cada fonte, sem conteúdo, antes de qualquer persistência.
          for (const r of rows) await registrarEvento(tx, escopo, r.id, correlacaoId);
          escopo = await autorizar(tx, ator, d.recurso, "exportar");
          if (hash(await obterPedido()) !== hash(p) || hash(await obterFonte()) !== assinatura)
            throw new AcessoNegado();
          const chaveiro = chaves();
          const envelope = await reservarEnvelope(
            tx,
            chaveiro,
            chaveiro.cifrarExportacaoTitular(
              JSON.stringify({
                versao: 1,
                categoria: "clinico",
                parcial: true,
                solicitacaoId: p.id,
                solicitacaoVersao: p.versao,
                pacienteId: p.pacienteId,
                autorUsuarioId: ator.id,
                recurso: d.recurso,
                registros: rows.map((r) => ({ id: r.id, revisao: r.revisao, texto: r.texto })),
              }),
              {
                clinicaId: ator.clinicaId,
                solicitacaoId: p.id,
                registroId: exportacaoId,
                recurso: "exportacaoTitular",
                campo: "conteudoCifrado",
              },
            ),
          );
          await adapters.guardar(tx, {
            id: exportacaoId,
            clinicaId: ator.clinicaId,
            solicitacaoId: p.id,
            solicitacaoVersao: p.versao,
            autorUsuarioId: ator.id,
            autorProfissionalId: escopo.profissionalId!,
            pacienteId: p.pacienteId,
            recurso: d.recurso,
            categoria: "clinico",
            parcial: true,
            aprovacaoId: p.aprovacaoId,
            aprovacaoHash: p.aprovacaoHash,
            correlacaoId,
            fontesHash: assinatura,
            quantidadeFontes: rows.length,
            envelope,
            ttlMinutos: config.minutos,
            politica: config.politica,
          });
          // Reautorização após a persistência: revogação/fonte alterada causa rollback total.
          escopo = await autorizar(tx, ator, d.recurso, "exportar");
          if (hash(await obterPedido()) !== hash(p) || hash(await obterFonte()) !== assinatura)
            throw new AcessoNegado();
          for (const r of rows) await registrarEvento(tx, escopo, r.id, correlacaoId);
          return {
            id: exportacaoId,
            solicitacaoId: p.id,
            solicitacaoVersao: p.versao,
            estado: "preparada",
            categoria: "clinico",
            parcial: true,
          };
        },
        { isolationLevel: "Serializable" },
      );
    },
  };
}
