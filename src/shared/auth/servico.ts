import { conferirSegundoFatorLogin } from "./mfa-login";
import { z } from "zod";
import type { PrismaClient } from "../database/generated/prisma/client";
import { conferirSenha } from "./senhas";
import { consumirLimites } from "./limites";

export const DURACAO_SESSAO_MS = 8 * 60 * 60_000;
export const INATIVIDADE_MS = 30 * 60_000;
export class SessaoInvalida extends Error {
  constructor() {
    super("Sessão inválida ou expirada");
  }
}
const credenciaisSchema = z.object({
  email: z.string().trim().toLowerCase().pipe(z.email().max(254)),
  senha: z.string().min(1).max(128),
  codigoMfa: z.string().max(32).optional(),
  tipoMfa: z.enum(["totp", "recuperacao"]).optional(),
});
const uuid = z.uuid();
export type Identidade = { id: string; nome: string; clinicaId: string; expiraEm: Date };

export function origemTentativa(headers: Record<string, string | string[] | undefined>) {
  // O runtime do App Router não expõe de forma confiável o par remoto da conexão.
  // Não confiar em cabeçalhos de IP evita que tráfego direto forje uma nova origem e
  // contorne os limites de tentativa. A proteção por IP deve ficar na borda/proxy.
  void headers;
  return "origem-compartilhada";
}

export function criarServicoAuth(banco: PrismaClient, secret: string, agora = () => new Date()) {
  const consumirLimite = (email: string, origem: string) =>
    consumirLimites(
      banco,
      secret,
      [
        { chave: `conta:${email}`, maximo: 5 },
        { chave: `origem:${origem}`, maximo: 100 },
      ],
      agora(),
    );
  return {
    async entrar(entrada: unknown, origem: string) {
      const dados = credenciaisSchema.safeParse(entrada);
      // Também limitar entradas malformadas, sem armazenar e-mail/IP em claro.
      const email = dados.success ? dados.data.email : "entrada-invalida";
      if (!(await consumirLimite(email, origem))) return null;
      if (!dados.success) {
        await conferirSenha("entrada-invalida", null);
        return null;
      }
      const usuario = await banco.usuario.findUnique({
        where: { email },
        include: { clinica: true },
      });
      const senhaCorreta = await conferirSenha(dados.data.senha, usuario?.senhaHash ?? null);
      if (!usuario || !senhaCorreta || !usuario.ativo || !usuario.clinica.ativa) return null;
      // Evita emitir uma sessão com senha antiga se houver troca durante o Argon2.
      return banco.$transaction(async (tx) => {
        await tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${usuario.id}::uuid FOR UPDATE`;
        const atual = await tx.usuario.findUnique({
          where: { id: usuario.id },
          include: { clinica: true },
        });
        if (
          !atual?.ativo ||
          !atual.clinica.ativa ||
          atual.senhaHash !== usuario.senhaHash ||
          atual.versaoCredenciais !== usuario.versaoCredenciais
        )
          return null;
        const instante = agora();
        const fator = await conferirSegundoFatorLogin(
          tx,
          atual,
          dados.data,
          instante,
          async () =>
            (
              await import("../../modules/identidade/infrastructure/mfa/configuracao")
            ).obterCofreMfa(),
          process.env.AM_MFA_LOGIN_INTEGRADO === "true",
        );
        if (!fator) return null;
        const sessao = await tx.sessaoAutenticacao.create({
          data: {
            usuarioId: atual.id,
            versaoCredenciais: atual.versaoCredenciais,
            emitidaEm: instante,
            ultimaAtividadeEm: instante,
            expiraEm: new Date(instante.getTime() + DURACAO_SESSAO_MS),
          },
        });
        return { id: atual.id, sessaoId: sessao.id };
      });
    },
    async validar(sessaoId: unknown, usuarioId: unknown): Promise<Identidade> {
      if (!uuid.safeParse(sessaoId).success || !uuid.safeParse(usuarioId).success)
        throw new SessaoInvalida();
      const instante = agora();
      // Verificação sem cache; só escrever atividade quando passou ao menos um minuto.
      const linhas = await banco.$queryRaw<Identidade[]>`
        WITH validas AS MATERIALIZED (
          SELECT s.id AS "sessaoId", u.id, u.nome, u."clinicaId", s."expiraEm"
          FROM "SessaoAutenticacao" s
          JOIN "Usuario" u ON u.id = s."usuarioId"
          JOIN "Clinica" c ON c.id = u."clinicaId"
          WHERE s.id = ${sessaoId as string}::uuid AND s."usuarioId" = ${usuarioId as string}::uuid
            AND u.ativo AND c.ativa AND u."versaoCredenciais" = s."versaoCredenciais"
            AND s."revogadaEm" IS NULL AND s."emitidaEm" <= ${instante}
            AND s."expiraEm" > ${instante}
            AND s."ultimaAtividadeEm" > ${new Date(instante.getTime() - INATIVIDADE_MS)}
        ), atividade AS (
          UPDATE "SessaoAutenticacao" s SET "ultimaAtividadeEm" = ${instante}
          FROM validas v WHERE s.id = v."sessaoId" AND s."revogadaEm" IS NULL
            AND s."ultimaAtividadeEm" < ${new Date(instante.getTime() - 60_000)}
          RETURNING s.id
        ) SELECT id, nome, "clinicaId", "expiraEm" FROM validas`;
      if (!linhas[0]) throw new SessaoInvalida();
      return linhas[0];
    },
    async sair(sessaoId: unknown) {
      if (!uuid.safeParse(sessaoId).success) return;
      await banco.sessaoAutenticacao.updateMany({
        where: { id: sessaoId as string, revogadaEm: null },
        data: { revogadaEm: agora() },
      });
    },
  };
}
