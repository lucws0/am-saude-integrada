import { z } from "zod";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import type { ChaveiroClinico } from "../../../shared/crypto/campos";
import { reservarEnvelope } from "../../../shared/crypto/persistencia";
import { ConflitoPrivacidade } from "../domain/solicitacoes";
import {
  registroDescarteAnexosSchema,
  registroTrilhaEliminacaoSchema,
  trilhaEliminacaoSchema,
  type TrilhaEliminacao,
} from "../domain/trilha-eliminacao";

type Escopo = { id: string; clinicaId: string; pacienteId: string };
type Tx = Prisma.TransactionClient;

/** Mantém o envelope dentro do transporte administrativo de 8 KiB com folga. */
export const LIMITE_IDS_ELIMINACAO = 50;

export async function lerOrigemEliminacao(tx: Tx, s: Escopo, comandoOrigemId: string) {
  const origem = await tx.comandoTitular.findFirst({
    where: {
      id: comandoOrigemId,
      clinicaId: s.clinicaId,
      solicitacaoId: s.id,
      acao: { in: ["executar", "importar_trilha_eliminacao"] },
    },
    select: { resultado: true, acao: true },
  });
  const r = registroTrilhaEliminacaoSchema.safeParse(origem?.resultado);
  if (
    !r.success ||
    r.data.pacienteId !== s.pacienteId ||
    r.data.operacao !==
      (origem?.acao === "executar" ? "eliminado" : "trilha_eliminacao_importada") ||
    r.data.anexosRemovidosIds.length > LIMITE_IDS_ELIMINACAO
  )
    throw new ConflitoPrivacidade("TRILHA_ELIMINACAO_INDISPONIVEL");
  return { ...r.data, operacao: "eliminado" as const };
}

const conteudoSchema = z.strictObject({
  formato: z.literal(1),
  finalidade: z.literal("reaplicacao_eliminacao"),
  clinicaId: z.uuid(),
  solicitacaoOrigemId: z.uuid(),
  comandoOrigemId: z.uuid(),
  registro: registroDescarteAnexosSchema,
});

function contexto(
  clinicaId: string,
  trilha: Pick<TrilhaEliminacao, "solicitacaoOrigemId" | "artefatoId">,
) {
  return {
    clinicaId,
    recurso: "exportacaoTitular" as const,
    solicitacaoId: trilha.solicitacaoOrigemId,
    registroId: trilha.artefatoId,
    campo: "conteudoCifrado" as const,
  };
}

export async function exportarTrilhaEliminacao(
  tx: Tx,
  s: Escopo,
  comandoOrigemId: string,
  artefatoId: string,
  categoria: string,
  chaveiro: ChaveiroClinico,
) {
  const registro = await lerOrigemEliminacao(tx, s, comandoOrigemId);
  if (registro.categoria !== categoria)
    throw new ConflitoPrivacidade("TRILHA_ELIMINACAO_INDISPONIVEL");
  const identificacao = {
    formato: 1 as const,
    finalidade: "reaplicacao_eliminacao" as const,
    solicitacaoOrigemId: s.id,
    artefatoId,
  };
  const texto = JSON.stringify({
    formato: 1,
    finalidade: "reaplicacao_eliminacao",
    clinicaId: s.clinicaId,
    solicitacaoOrigemId: s.id,
    comandoOrigemId,
    registro,
  });
  const envelope = await reservarEnvelope(
    tx,
    chaveiro,
    chaveiro.cifrarExportacaoTitular(texto, contexto(s.clinicaId, identificacao)),
  );
  return trilhaEliminacaoSchema.parse({ ...identificacao, envelope: JSON.stringify(envelope) });
}

export function importarTrilhaEliminacao(
  s: Escopo,
  entrada: TrilhaEliminacao,
  chaveiro: ChaveiroClinico,
) {
  try {
    const trilha = trilhaEliminacaoSchema.parse(entrada);
    const texto = chaveiro.abrirExportacaoTitular(
      JSON.parse(trilha.envelope),
      contexto(s.clinicaId, trilha),
    );
    const conteudo = conteudoSchema.parse(JSON.parse(texto));
    if (
      conteudo.clinicaId !== s.clinicaId ||
      conteudo.registro.pacienteId !== s.pacienteId ||
      conteudo.solicitacaoOrigemId !== trilha.solicitacaoOrigemId ||
      conteudo.registro.anexosRemovidosIds.length > LIMITE_IDS_ELIMINACAO
    )
      throw new Error();
    return {
      ...conteudo.registro,
      operacao: "trilha_eliminacao_importada" as const,
      executado: false,
      artefatoOrigemId: trilha.artefatoId,
      solicitacaoOriginalId: conteudo.solicitacaoOrigemId,
      comandoOriginalId: conteudo.comandoOrigemId,
    };
  } catch {
    throw new ConflitoPrivacidade(
      "TRILHA_EXTERNA_INVALIDA",
      "Não foi possível validar a trilha para esta clínica e paciente.",
    );
  }
}
