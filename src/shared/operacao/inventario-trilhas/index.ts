import { createHash, randomUUID } from "node:crypto";
import { z } from "zod";
import { trilhaContatosSchema } from "../../../modules/privacidade/domain/trilha-contatos";
import { trilhaEliminacaoSchema } from "../../../modules/privacidade/domain/trilha-eliminacao";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const finalidadeTrilha = z.enum(["reaplicacao_contatos", "reaplicacao_eliminacao"]);
const entradaSchema = z
  .strictObject({
    arquivo: z.string().max(41),
    artefatoId: z.uuid(),
    solicitacaoOrigemId: z.uuid(),
    finalidade: finalidadeTrilha,
    sha256: hash,
  })
  .refine((e) => e.arquivo === `${e.artefatoId.toLowerCase()}.json`);
const entradasSchema = z
  .array(entradaSchema)
  .min(1)
  .max(1000)
  .refine(
    (entradas) => new Set(entradas.map((e) => e.artefatoId.toLowerCase())).size === entradas.length,
  );
export const inventarioTrilhasSchema = z.strictObject({
  formato: z.literal(1),
  // Valor antigo continua legível; novos inventários cobrem os dois formatos de trilha.
  escopo: z.enum(["arquivos_trilhas_contatos", "arquivos_trilhas"]),
  id: z.uuid(),
  criadoEm: z.iso.datetime(),
  arquivos: entradasSchema,
});
export type EntradaInventarioTrilhas = z.infer<typeof entradaSchema>;
export type InventarioTrilhas = z.infer<typeof inventarioTrilhasSchema>;
const sha256 = (valor: string) => createHash("sha256").update(valor).digest("hex");

export function entradaInventarioTrilha(arquivo: string, valor: unknown): EntradaInventarioTrilhas {
  const eliminacao = trilhaEliminacaoSchema.safeParse(valor);
  const trilha = eliminacao.success ? eliminacao.data : trilhaContatosSchema.parse(valor);
  return entradaSchema.parse({
    arquivo,
    artefatoId: trilha.artefatoId,
    solicitacaoOrigemId: trilha.solicitacaoOrigemId,
    finalidade: trilha.finalidade ?? "reaplicacao_contatos",
    sha256: sha256(JSON.stringify(trilha)),
  });
}
export function criarInventarioTrilhas(entradas: EntradaInventarioTrilhas[]): InventarioTrilhas {
  return inventarioTrilhasSchema.parse({
    formato: 1,
    escopo: "arquivos_trilhas",
    id: randomUUID(),
    criadoEm: new Date().toISOString(),
    arquivos: [...entradas].sort((a, b) =>
      a.arquivo < b.arquivo ? -1 : a.arquivo > b.arquivo ? 1 : 0,
    ),
  });
}
/** A impressão esperada deve vir de registro confiável separado da pasta conferida. */
export function hashInventarioTrilhas(inventario: unknown) {
  return sha256(JSON.stringify(inventarioTrilhasSchema.parse(inventario)));
}
export function conferirInventarioTrilhas(
  inventario: unknown,
  hashEsperado: string,
  entradasAtuais: EntradaInventarioTrilhas[],
) {
  const esperado = inventarioTrilhasSchema.parse(inventario);
  if (hashInventarioTrilhas(esperado) !== hash.parse(hashEsperado))
    throw new Error("Inventário diverge do checkpoint confiável.");
  const atuais = entradasSchema.parse(entradasAtuais);
  const porArquivo = new Map(atuais.map((e) => [e.arquivo, e]));
  if (
    atuais.length !== esperado.arquivos.length ||
    esperado.arquivos.some((e) => {
      const atual = porArquivo.get(e.arquivo);
      return (
        !atual ||
        atual.sha256 !== e.sha256 ||
        atual.artefatoId !== e.artefatoId ||
        atual.solicitacaoOrigemId !== e.solicitacaoOrigemId ||
        atual.finalidade !== e.finalidade
      );
    })
  )
    throw new Error("Conjunto de trilhas ausente, excedente ou divergente.");
  return {
    conferido: true as const,
    escopo: esperado.escopo,
    inventarioId: esperado.id,
    criadoEm: esperado.criadoEm,
    arquivos: atuais.length,
  };
}
