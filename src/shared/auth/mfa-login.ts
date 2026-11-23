import { randomBytes } from "node:crypto";
import { z } from "zod";
import type { Prisma, PrismaClient } from "../database/generated/prisma/client";
import type { CofreMfa } from "../../modules/identidade/application/mfa/cofre";

// Validar o documento inteiro antes de decidir que uma conta não exige fator.
// O estado pendente legítimo também contém segredo, prazo e contador inicial.
const estadoMfaSchema = z
  .strictObject({
    segredoCifrado: z.string().min(1).max(2048),
    ativo: z.boolean(),
    cadastroExpiraEm: z.number().int().nonnegative().max(Number.MAX_SAFE_INTEGER),
    ultimoContador: z.number().int().min(-1).max(Number.MAX_SAFE_INTEGER),
    recuperacaoHashes: z.array(z.string().regex(/^[a-f0-9]{64}$/)).max(10),
  })
  .refine((estado) =>
    estado.ativo
      ? estado.ultimoContador >= 0 &&
        new Set(estado.recuperacaoHashes).size === estado.recuperacaoHashes.length
      : estado.ultimoContador === -1 && estado.recuperacaoHashes.length === 0,
  );

type UsuarioConferido = { id: string; clinicaId: string; versaoCredenciais: number };
/** Somente após senha atual verificada e lock do usuário. A sessão será criada pelo
 * chamador na MESMA transação; nenhuma prova interna é devolvida ao cliente. */
export async function conferirSegundoFatorLogin(
  tx: Prisma.TransactionClient,
  usuario: UsuarioConferido,
  entrada: { codigoMfa?: string; tipoMfa?: "totp" | "recuperacao" },
  instante: Date,
  obterCofre: () => CofreMfa | Promise<CofreMfa>,
  integrado: boolean,
) {
  // Compatibilidade com o chamador atual; o gate não decide a exigência do fator.
  void integrado;
  const [estrutura] = await tx.$queryRaw<
    { existe: boolean }[]
  >`SELECT to_regclass('"MfaNativo"') IS NOT NULL existe`;
  // O gate controla cadastro, nunca disponibilidade/integridade da proteção de login.
  if (estrutura?.existe !== true) throw new Error("Estrutura MFA indisponível");
  const registros = await tx.$queryRaw<
    { estado: unknown; somenteLimite: boolean; inicioJanela: bigint; tentativas: number }[]
  >`SELECT estado, estado IS NULL AS "somenteLimite", "inicioJanela", tentativas FROM "MfaNativo" WHERE "usuarioId"=${usuario.id}::uuid AND "clinicaId"=${usuario.clinicaId}::uuid`;
  if (registros.length === 0) return true;
  if (registros.length !== 1) throw new Error("Estado MFA indisponível");
  const registro = registros[0];
  // consumirTentativa cria uma linha de limitador antes de existir cadastro.
  // SQL NULL é legítimo nesse protocolo; JSON null NÃO equivale a SQL NULL.
  if (registro.somenteLimite === true && registro.estado === null) {
    if (
      typeof registro.inicioJanela !== "bigint" ||
      registro.inicioJanela < 0n ||
      registro.inicioJanela > BigInt(Number.MAX_SAFE_INTEGER) ||
      !Number.isInteger(registro.tentativas) ||
      registro.tentativas < 1 ||
      registro.tentativas > 1_000_000
    )
      throw new Error("Estado MFA indisponível");
    return true;
  }
  const estado = estadoMfaSchema.safeParse(registro.estado);
  if (!estado.success) throw new Error("Estado MFA indisponível");
  if (!estado.data.ativo) return true;
  // Conta com MFA cadastrado nunca recebe fallback para senha isolada.
  const cofre = await obterCofre();
  const [
    { criarBancoPrismaMfa },
    { criarProvasSqlMfa, hashProvaMfa },
    { criarRepositorioSqlMfa },
    { criarServicoMfa },
  ] = await Promise.all([
    import("../../modules/identidade/application/mfa/prisma"),
    import("../../modules/identidade/application/mfa/provas-sql"),
    import("../../modules/identidade/application/mfa/repositorio-sql"),
    import("../../modules/identidade/application/mfa/servico"),
  ]);
  const comprovante = randomBytes(32).toString("hex");
  await tx.$executeRaw`INSERT INTO "MfaProva"(hash,"clinicaId","usuarioId",finalidade,"versaoCredenciais","emitidaEm","expiraEm") VALUES (${hashProvaMfa(comprovante)},${usuario.clinicaId}::uuid,${usuario.id}::uuid,'senha',${usuario.versaoCredenciais},${instante},${new Date(instante.getTime() + 60000)})`;
  // O factory reutiliza a transação aberta; a confirmação externa ocorre só após
  // o COMMIT que também contém SessaoAutenticacao.
  const transacional = {
    $transaction: async <T>(fn: (t: Prisma.TransactionClient) => Promise<T>) => fn(tx),
  } as PrismaClient;
  const adapter = criarBancoPrismaMfa(transacional);
  const provas = criarProvasSqlMfa(
    async () => {},
    () => instante,
  );
  const servico = criarServicoMfa(criarRepositorioSqlMfa(adapter.banco, provas), cofre, () =>
    instante.getTime(),
  );
  const resultado = await servico.verificar(
    { clinicaId: usuario.clinicaId, usuarioId: usuario.id, comprovante },
    entrada.codigoMfa ?? "",
    entrada.tipoMfa ?? "totp",
  );
  return resultado?.verificado === true;
}
