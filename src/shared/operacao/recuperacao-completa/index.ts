import { createHash } from "node:crypto";
import { performance } from "node:perf_hooks";
import { z } from "zod";
import { contextoSchema, type ChaveiroClinico } from "../../crypto/campos";

const hash = z.string().regex(/^[a-f0-9]{64}$/);
const referencia = z.string().regex(/^sintetico-[a-z0-9-]{1,64}$/);
const chave = z.string().regex(/^[a-zA-Z0-9_-]{1,64}$/);
const objetoSchema = z.strictObject({
  id: referencia,
  versao: referencia,
  sha256: hash,
  bytes: z
    .number()
    .int()
    .positive()
    .max(1024 * 1024),
  chaveId: chave,
  chaveVersao: referencia,
  contexto: contextoSchema,
});
export const manifestoSchema = z
  .strictObject({
    formato: z.literal(1),
    ambiente: z.literal("ensaio"),
    dados: z.literal("sinteticos"),
    conjuntoId: z.uuid(),
    banco: z.strictObject({ versao: referencia, sha256: hash }),
    objetos: z.array(objetoSchema).min(1).max(32),
  })
  .superRefine((m, ctx) => {
    if (new Set(m.objetos.map((o) => o.id)).size !== m.objetos.length)
      ctx.addIssue({ code: "custom", message: "Identidade repetida." });
    const versoes = new Map<string, string>();
    for (const o of m.objetos) {
      if (
        !o.contexto.campo.startsWith("arquivo:") ||
        (versoes.has(o.chaveId) && versoes.get(o.chaveId) !== o.chaveVersao)
      )
        ctx.addIssue({ code: "custom", message: "Referência incompatível." });
      versoes.set(o.chaveId, o.chaveVersao);
    }
  });
export type Manifesto = z.infer<typeof manifestoSchema>;
export type Objeto = Manifesto["objetos"][number];
export const sha256 = (bytes: Buffer) => createHash("sha256").update(bytes).digest("hex");
export const FIXTURE = Buffer.from("am-ensaio-recuperacao-completa:v1:somente-sintetico");

/** Adapters são confiáveis, isolados e não devem registrar argumentos ou erros brutos. */
export interface Adapters {
  banco: {
    conferirCopia(ref: Manifesto["banco"]): Promise<void>;
    restaurar(ref: Manifesto["banco"]): Promise<void>;
    conferirDestino(): Promise<void>;
  };
  objetos: {
    lerCopia(ref: Objeto): Promise<{ versao: string; bytes: Buffer }>;
    restaurar(ref: Objeto, bytes: Buffer): Promise<void>;
    lerDestino(ref: Objeto): Promise<{ versao: string; bytes: Buffer }>;
  };
  chaveiro: {
    recuperar(ref: { id: string; versao: string }): Promise<{
      id: string;
      versao: string;
      chaveiro: Pick<ChaveiroClinico, "abrirArquivo">;
    }>;
  };
  /** Reaplica exclusões posteriores ao snapshot; obrigatório mesmo sem exclusões pendentes. */
  reaplicacao: {
    reaplicar(): Promise<void>;
  };
  /** Reaplica a anonimização administrativa antes da conferência final. */
  anonimizacao: {
    reaplicar(): Promise<void>;
  };
}
type Etapa =
  | "manifesto"
  | "banco-copia"
  | "chaveiro-objetos"
  | "banco-restore"
  | "objetos-restore"
  | "reaplicacao"
  | "anonimizacao"
  | "conferencia";
export interface Relatorio {
  escopo: "ensaio-sintetico";
  sucesso: boolean;
  etapas: { etapa: Etapa; sucesso: boolean; duracaoMs: number }[];
  duracaoTotalMs: number;
  rtoObservadoMs: number | null;
}

/** Fail-closed: interrompe a sequência; falhas não implicam rollback dos adapters. */
export async function recuperarCompleto(entrada: unknown, adapters: Adapters): Promise<Relatorio> {
  const inicio = performance.now();
  const etapas: Relatorio["etapas"] = [];
  const executar = async <T>(etapa: Etapa, acao: () => Promise<T> | T): Promise<T> => {
    const t = performance.now();
    try {
      const valor = await acao();
      etapas.push({ etapa, sucesso: true, duracaoMs: performance.now() - t });
      return valor;
    } catch {
      etapas.push({ etapa, sucesso: false, duracaoMs: performance.now() - t });
      throw new Error("Etapa recusada.");
    }
  };
  let sucesso = false;
  try {
    // Snapshot impede mudanças do chamador durante awaits.
    const m = await executar("manifesto", () => manifestoSchema.parse(structuredClone(entrada)));
    await executar("banco-copia", () => adapters.banco.conferirCopia(m.banco));
    const copias = await executar("chaveiro-objetos", async () => {
      const resultado = [];
      for (const o of m.objetos) {
        const k = await adapters.chaveiro.recuperar({ id: o.chaveId, versao: o.chaveVersao });
        if (k.id !== o.chaveId || k.versao !== o.chaveVersao) throw new Error();
        const copia = await adapters.objetos.lerCopia(o);
        const bytes = conferirObjeto(o, copia, k.chaveiro);
        resultado.push({ o, bytes, chaveiro: k.chaveiro });
      }
      return resultado;
    });
    await executar("banco-restore", () => adapters.banco.restaurar(m.banco));
    await executar("objetos-restore", async () => {
      for (const c of copias) await adapters.objetos.restaurar(c.o, Buffer.from(c.bytes));
    });
    await executar("reaplicacao", () => adapters.reaplicacao.reaplicar());
    await executar("anonimizacao", () => adapters.anonimizacao.reaplicar());
    await executar("conferencia", async () => {
      await adapters.banco.conferirDestino();
      for (const c of copias)
        conferirObjeto(c.o, await adapters.objetos.lerDestino(c.o), c.chaveiro);
    });
    sucesso = true;
  } catch {
    // Nunca propagar mensagens, causas, metadados ou segredos dos adapters.
  }
  const duracaoTotalMs = performance.now() - inicio;
  return {
    escopo: "ensaio-sintetico",
    sucesso,
    etapas,
    duracaoTotalMs,
    rtoObservadoMs: sucesso ? duracaoTotalMs : null,
  };
}
function conferirObjeto(
  o: Objeto,
  copia: { versao: string; bytes: Buffer },
  k: Pick<ChaveiroClinico, "abrirArquivo">,
) {
  const bytes = Buffer.from(copia.bytes);
  if (copia.versao !== o.versao || bytes.length !== o.bytes || sha256(bytes) !== o.sha256)
    throw new Error();
  const e = JSON.parse(bytes.toString("utf8"));
  if (e.keyId !== o.chaveId || !k.abrirArquivo(e, o.contexto).equals(FIXTURE)) throw new Error();
  return bytes;
}
