import { randomUUID } from "node:crypto";
import { z } from "zod";
import type { PrismaClient } from "../../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../../shared/auth/policies/servidor";
import { AcessoNegado } from "../../../../../shared/auth/policies/erros";
import type { ChaveiroClinico } from "../../../../../shared/crypto/campos";
import { hashClinico } from "../../../../privacidade/application/aprovacao-clinica/prisma";
import { criarAdaptersPrismaExportacaoClinica } from "./prisma";

const uuid = z.uuid();
const digest = z.string().regex(/^[a-f0-9]{64}$/);
export const comandoEntregaClinica = z.strictObject({
  solicitacaoId: uuid,
  parcelaId: uuid,
  versao: z.number().int().positive(),
  recurso: z.enum(["registroPsicologico", "fisioterapia"]),
  usuarioEsperadoId: uuid,
  confirmarEntregaTitular: z.literal(true),
});
const baixaSchema = z.object({
  parcelaId: uuid,
  clinicaId: uuid,
  atorId: uuid,
  autorProfissionalId: uuid,
  correlacaoId: uuid,
  solicitacaoId: uuid,
  solicitacaoVersao: z.number().int().positive(),
  pacienteId: uuid,
  aprovacaoId: uuid,
  aprovacaoHash: digest,
  valida: z.literal(true),
});
export type MetadadosEntregaClinica = Readonly<{
  id: string;
  solicitacaoId: string;
  solicitacaoVersao: number;
  estado: "entregue";
  categoria: "clinico";
  parcial: true;
}>;
export class EntregaClinicaIndisponivel extends Error {
  constructor() {
    super("Entrega clínica indisponível.");
  }
}

/** Registro explícito da entrega autorizada ao titular, sem conteúdo clínico.
 * O envio físico ocorre fora do sistema; aqui só se registra a autoria e a ciência do autor.
 * Nenhum byte de prontuário, hash, envelope ou endereço é devolvido ao chamador.
 */
export function criarRegistroEntregaClinicaPrisma(
  banco: Pick<PrismaClient, "$transaction">,
  chaves: () => ChaveiroClinico,
  revalidarSessao: () => Promise<void>,
) {
  const adapters = criarAdaptersPrismaExportacaoClinica(chaves);
  return {
    async registrar(ator: Solicitante, entrada: unknown): Promise<MetadadosEntregaClinica> {
      const d = comandoEntregaClinica.parse(entrada);
      if (d.usuarioEsperadoId !== ator.id) throw new AcessoNegado();
      return banco.$transaction(
        async (tx) => {
          await revalidarSessao();
          let escopo = await autorizar(tx, ator, d.recurso, "exportar");
          if (!escopo.profissionalId) throw new AcessoNegado();
          const pedido = await adapters.pedido(tx, ator, d.solicitacaoId, d.recurso);
          if (
            pedido.id !== d.solicitacaoId ||
            pedido.clinicaId !== ator.clinicaId ||
            pedido.versao !== d.versao
          )
            throw new EntregaClinicaIndisponivel();
          // A PK de BaixaParcelaExportacaoClinica é a parcela: no máximo uma baixa própria.
          // Nenhuma coluna de conteúdo é selecionada.
          const [linha] = await tx.$queryRaw<unknown[]>`
          SELECT b."parcelaId",b."clinicaId",b."atorId",b."autorProfissionalId",b."correlacaoId",
            p."solicitacaoId",p."solicitacaoVersao",p."pacienteId",p."aprovacaoId",p."aprovacaoHash",
            p."expiraEm">clock_timestamp() valida
          FROM "BaixaParcelaExportacaoClinica" b
          JOIN "ParcelaExportacaoClinica" p ON p.id=b."parcelaId" AND p."clinicaId"=b."clinicaId"
          WHERE b."parcelaId"=${d.parcelaId}::uuid AND b."clinicaId"=${ator.clinicaId}::uuid
            AND b."atorId"=${ator.id}::uuid AND b."autorProfissionalId"=${escopo.profissionalId}::uuid
            AND p."solicitacaoId"=${d.solicitacaoId}::uuid AND p."solicitacaoVersao"=${d.versao}
            AND p."autorUsuarioId"=${ator.id}::uuid AND p.recurso=${d.recurso}
            AND p."aprovacaoId"=${pedido.aprovacaoId}::uuid AND p."aprovacaoHash"=${pedido.aprovacaoHash}
            AND p."expiraEm">clock_timestamp()
          FOR UPDATE OF b,p`;
          const conferida = baixaSchema.safeParse(linha);
          if (!conferida.success) throw new EntregaClinicaIndisponivel();
          const b = conferida.data;
          if (
            b.parcelaId !== d.parcelaId ||
            b.clinicaId !== ator.clinicaId ||
            b.atorId !== ator.id ||
            b.autorProfissionalId !== escopo.profissionalId ||
            b.solicitacaoId !== pedido.id ||
            b.solicitacaoVersao !== pedido.versao ||
            b.pacienteId !== pedido.pacienteId ||
            b.aprovacaoId !== pedido.aprovacaoId ||
            b.aprovacaoHash !== pedido.aprovacaoHash ||
            !b.valida
          )
            throw new EntregaClinicaIndisponivel();
          const correlacao = randomUUID();
          await revalidarSessao();
          escopo = await autorizar(tx, ator, d.recurso, "exportar");
          if (
            escopo.profissionalId !== b.autorProfissionalId ||
            hashClinico(await adapters.pedido(tx, ator, d.solicitacaoId, d.recurso)) !==
              hashClinico(pedido)
          )
            throw new EntregaClinicaIndisponivel();
          const n = await tx.$executeRaw`
          INSERT INTO "EntregaClinicaAutor" ("parcelaId","clinicaId","atorId","autorProfissionalId","baixaCorrelacaoId","correlacaoId")
          VALUES (${b.parcelaId}::uuid,${ator.clinicaId}::uuid,${ator.id}::uuid,${escopo.profissionalId}::uuid,
            ${b.correlacaoId}::uuid,${correlacao}::uuid)`;
          if (n !== 1) throw new EntregaClinicaIndisponivel();
          const auditados = await tx.$executeRaw`
          INSERT INTO "AuditoriaEntregaClinicaAutor" ("parcelaId","clinicaId","atorId","correlacaoId")
          VALUES (${b.parcelaId}::uuid,${ator.clinicaId}::uuid,${ator.id}::uuid,${correlacao}::uuid)`;
          if (auditados !== 1) throw new EntregaClinicaIndisponivel();
          await revalidarSessao();
          // O trigger diferido também reaplica contexto/aprovação/TTL no commit.
          return {
            id: correlacao,
            solicitacaoId: pedido.id,
            solicitacaoVersao: pedido.versao,
            estado: "entregue",
            categoria: "clinico",
            parcial: true,
          };
        },
        { isolationLevel: "Serializable", timeout: 20_000 },
      );
    },
  };
}
