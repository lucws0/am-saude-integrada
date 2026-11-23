import type { PrismaClient } from "../shared/database/generated/prisma/client";
import type { ResumoCicloAnexos } from "./anexos";
import {
  coletarFilaAnexos,
  criarAdapterEvidenciaAnexos,
  criarGravadorEvidenciaAnexos,
  EvidenciaAnexosIndisponivel,
} from "../shared/operacao/supervisao-workers/anexos";

/** Factory sem efeitos. Ausência de opt-in mantém a supervisão desabilitada. */
export function prepararEvidenciaWorkerAnexos(env: Record<string, string | undefined>) {
  if (
    env.SUPERVISAO_WORKERS_HABILITADA === undefined ||
    env.SUPERVISAO_WORKERS_HABILITADA === "false"
  )
    return undefined;
  if (env.SUPERVISAO_WORKERS_HABILITADA !== "true") throw new EvidenciaAnexosIndisponivel();
  const gravar = criarGravadorEvidenciaAnexos(env.SUPERVISAO_ANEXOS_EVIDENCIA_ARQUIVO ?? "");
  // Valida escopo antes de abrir banco. A ligação só é feita com banco explícito.
  criarAdapterEvidenciaAnexos(env, {
    coletar: async () => {
      throw new EvidenciaAnexosIndisponivel();
    },
    gravar,
  });
  const ambiente = { ...env };
  return (banco: PrismaClient) => {
    const publicar = criarAdapterEvidenciaAnexos(ambiente, {
      coletar: (ator) => coletarFilaAnexos(banco, ator),
      gravar,
    });
    return (resumo: ResumoCicloAnexos) => publicar(resumo);
  };
}
