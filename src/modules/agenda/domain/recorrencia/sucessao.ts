import { z } from "zod";
import { dataValida } from "../../../pacientes/domain/datas";
import { statusAgenda } from "../calendario";
import { ErroAgenda } from "../configuracao";
import { expandirSemanal, regraSemanalSchema } from "./semanal";
const identidade = z
  .string()
  .regex(/^\d{4}-\d{2}-\d{2}T(?:[01]\d|2[0-3]):[0-5]\d$/)
  .refine((s) => dataValida(s.slice(0, 10)));
const ocorrenciasSchema = z
  .array(
    z.strictObject({
      ocorrenciaId: z.uuid(),
      sessaoId: z.uuid(),
      identidadeOriginal: identidade,
      inicio: z.iso.datetime({ offset: true }),
      status: z.enum(statusAgenda),
      preservada: z.boolean().optional(),
    }),
  )
  .min(1)
  .max(52)
  .refine(
    (os) =>
      new Set(os.map((o) => o.identidadeOriginal)).size === os.length &&
      new Set(os.map((o) => o.sessaoId)).size === os.length,
    "Ocorrências repetidas não formam uma série válida.",
  );
const campos = regraSemanalSchema.shape;
export const novaRegraSchema = z.strictObject({
  primeiraData: campos.primeiraData,
  horario: campos.horario,
  intervaloSemanas: campos.intervaloSemanas,
  ate: campos.ate,
});
export type OcorrenciaParaSucessao = z.infer<typeof ocorrenciasSchema>[number];
/** Plano puro: não cancela nem reserva. Aplicação deve comparar versões e efetivar todo o plano em uma transação. */
export function planejarSucessao(entrada: {
  ocorrencias: unknown;
  aPartirDe: string;
  novaRegra: unknown;
  fusoHorario: string;
  agora: Date;
}) {
  if (!Number.isFinite(entrada.agora.getTime()))
    throw new ErroAgenda(400, "INSTANTE_INVALIDO", "Instante de referência inválido.");
  const ocorrencias = ocorrenciasSchema
    .parse(entrada.ocorrencias)
    .sort((a, b) => a.identidadeOriginal.localeCompare(b.identidadeOriginal));
  const corte = identidade.parse(entrada.aPartirDe);
  if (!ocorrencias.some((o) => o.identidadeOriginal === corte))
    throw new ErroAgenda(404, "CORTE_INDISPONIVEL", "Escolha uma ocorrência original da série.");
  const selecionadas = ocorrencias.filter((o) => o.identidadeOriginal >= corte);
  const expansao = expandirSemanal(
    { ...novaRegraSchema.parse(entrada.novaRegra), quantidade: selecionadas.length },
    entrada.fusoHorario,
  );
  if (expansao.ocorrencias.length !== selecionadas.length)
    throw new ErroAgenda(
      400,
      "TERMINO_INSUFICIENTE",
      "O término precisa comportar todas as posições futuras, inclusive exceções preservadas.",
    );
  if (new Date(expansao.ocorrencias[0].inicio) <= entrada.agora)
    throw new ErroAgenda(400, "HORARIO_PASSADO", "A série sucessora precisa começar no futuro.");
  const alterar = [];
  const preservadas: (OcorrenciaParaSucessao & {
    motivo: string;
    identidadeSucessora: string | null;
  })[] = [];
  for (const o of ocorrencias) {
    const indice = selecionadas.findIndex((s) => s.ocorrenciaId === o.ocorrenciaId);
    const destino = indice >= 0 ? expansao.ocorrencias[indice] : null;
    const motivo = !destino
      ? "anterior_ao_corte"
      : o.preservada
        ? "excecao_herdada"
        : new Date(o.inicio) <= entrada.agora
          ? "sessao_passada"
          : o.status === "cancelado"
            ? "cancelamento_individual"
            : o.status === "remarcado"
              ? "remarcacao_individual"
              : ["compareceu", "faltou"].includes(o.status)
                ? "sessao_finalizada"
                : null;
    if (motivo)
      preservadas.push({ ...o, motivo, identidadeSucessora: destino?.identidadeOriginal ?? null });
    else alterar.push({ ...o, destino: destino! });
  }
  if (!alterar.length)
    throw new ErroAgenda(
      409,
      "SEM_OCORRENCIAS_ALTERAVEIS",
      "Não há sessões futuras abertas para alterar neste trecho.",
    );
  return {
    regraSucessora: expansao.regra,
    fusoHorario: expansao.fusoHorario,
    alterar,
    preservadas,
  };
}
