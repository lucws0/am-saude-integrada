import { z } from "zod";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import type { ChaveiroClinico } from "../../../shared/crypto/campos";
import { reservarEnvelope } from "../../../shared/crypto/persistencia";
import { ConflitoPrivacidade } from "../domain/solicitacoes";
import {
  registroDescarteContatosSchema,
  trilhaContatosSchema,
  type TrilhaContatos,
} from "../domain/trilha-contatos";

type Escopo = { id: string; clinicaId: string; pacienteId: string };
type Tx = Prisma.TransactionClient;
export async function lerOrigemDescarte(tx: Tx, s: Escopo, comandoOrigemId: string) {
  const origem = await tx.comandoTitular.findFirst({
    where: {
      id: comandoOrigemId,
      clinicaId: s.clinicaId,
      solicitacaoId: s.id,
      acao: { in: ["executar", "importar_trilha_contatos"] },
    },
    select: { resultado: true, acao: true },
  });
  const r = registroDescarteContatosSchema.safeParse(origem?.resultado);
  if (
    !r.success ||
    r.data.pacienteId !== s.pacienteId ||
    r.data.operacao !==
      (origem?.acao === "executar" ? "contatos_removidos" : "trilha_contatos_importada")
  )
    throw new ConflitoPrivacidade("TRILHA_DESCARTE_INDISPONIVEL");
  return { ...r.data, operacao: "contatos_removidos" as const };
}
const conteudoSchema = z.strictObject({
  formato: z.literal(1),
  finalidade: z.literal("reaplicacao_contatos"),
  clinicaId: z.uuid(),
  solicitacaoOrigemId: z.uuid(),
  comandoOrigemId: z.uuid(),
  registro: registroDescarteContatosSchema,
});
function contexto(
  clinicaId: string,
  trilha: Pick<TrilhaContatos, "solicitacaoOrigemId" | "artefatoId">,
) {
  return {
    clinicaId,
    recurso: "exportacaoTitular" as const,
    solicitacaoId: trilha.solicitacaoOrigemId,
    registroId: trilha.artefatoId,
    campo: "conteudoCifrado" as const,
  };
}
export async function exportarTrilhaContatos(
  tx: Tx,
  s: Escopo,
  comandoOrigemId: string,
  artefatoId: string,
  chaveiro: ChaveiroClinico,
) {
  const registro = await lerOrigemDescarte(tx, s, comandoOrigemId);
  if (registro.removidos > 100) throw new ConflitoPrivacidade("LIMITE_TRILHA_CONTATOS");
  const identificacao = {
    formato: 1 as const,
    finalidade: "reaplicacao_contatos" as const,
    solicitacaoOrigemId: s.id,
    artefatoId,
  };
  const texto = JSON.stringify({
    formato: 1,
    finalidade: "reaplicacao_contatos",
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
  return trilhaContatosSchema.parse({ ...identificacao, envelope: JSON.stringify(envelope) });
}
export function importarTrilhaContatos(
  s: Escopo,
  entrada: TrilhaContatos,
  chaveiro: ChaveiroClinico,
) {
  try {
    const trilha = trilhaContatosSchema.parse(entrada);
    const texto = chaveiro.abrirExportacaoTitular(
      JSON.parse(trilha.envelope),
      contexto(s.clinicaId, trilha),
    );
    const conteudo = conteudoSchema.parse(JSON.parse(texto));
    if (
      conteudo.clinicaId !== s.clinicaId ||
      conteudo.registro.pacienteId !== s.pacienteId ||
      conteudo.solicitacaoOrigemId !== trilha.solicitacaoOrigemId ||
      conteudo.registro.removidos > 100 ||
      conteudo.registro.operacao !== "contatos_removidos"
    )
      throw new Error();
    return {
      ...conteudo.registro,
      operacao: "trilha_contatos_importada",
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
