import "server-only";
import type { Prisma, PrismaClient } from "../../../../shared/database/generated/prisma/client";
import type { CofreMfa } from "./cofre";
import { criarBancoPrismaMfa } from "./prisma";
import { criarProvasSqlMfa, type IdentidadeProvaMfa } from "./provas-sql";
import { criarRegistroSenhaMfa } from "./registro-senha";
import { criarRepositorioSqlMfa } from "./repositorio-sql";
import { criarServicoMfa, type AtorMfa } from "./servico";

/** Callback somente para escrita no banco recebido; nenhum cookie/evento externo antes do commit. */
export function criarIntegracaoMfaPrisma<T>(
  prisma: PrismaClient,
  cofre: CofreMfa,
  secretLimites: string,
  emitirSessao: (
    tx: Prisma.TransactionClient,
    identidade: IdentidadeProvaMfa,
    instante: Date,
  ) => Promise<T>,
  agora = () => new Date(),
) {
  const adapter = criarBancoPrismaMfa(prisma);
  const provasCadastro = criarProvasSqlMfa(async () => {
    throw new Error("Prova de senha não autoriza cadastro");
  }, agora);
  const cadastro = criarServicoMfa(
    criarRepositorioSqlMfa(adapter.banco, provasCadastro),
    cofre,
    () => agora().getTime(),
  );
  return {
    registrarProvaSenha: criarRegistroSenhaMfa(prisma, adapter.banco, secretLimites, agora),
    iniciarCadastro: cadastro.iniciarCadastro,
    confirmarCadastro: cadastro.confirmarCadastro,
    async verificarComSessao(ator: AtorMfa, codigo: string, tipo: "totp" | "recuperacao" = "totp") {
      // Estado do resultado pertence à invocação, nunca a singleton compartilhado entre usuários.
      const emissao: { resultado?: { valor: T } } = {};
      const provas = criarProvasSqlMfa(async (sql, identidade, instante) => {
        emissao.resultado = {
          valor: await emitirSessao(adapter.transacaoPrisma(sql), identidade, instante),
        };
      }, agora);
      const servico = criarServicoMfa(criarRepositorioSqlMfa(adapter.banco, provas), cofre, () =>
        agora().getTime(),
      );
      const resultado = await servico.verificar(ator, codigo, tipo);
      if (!resultado) return null;
      if (!emissao.resultado) throw new Error("Sessão MFA não emitida");
      return { verificado: true as const, sessao: emissao.resultado.valor };
    },
  };
}
