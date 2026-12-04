import { createHash, randomBytes } from "node:crypto";
import { z } from "zod";
import type { PrismaClient, Prisma } from "../../../shared/database/generated/prisma/client";
import type { TransporteAcesso } from "../../../shared/email/local";
import { gerarHashSenha } from "../../../shared/auth/senhas";
import { consumirLimites } from "../../../shared/auth/limites";
import {
  conviteSchema,
  alterarUsuarioSchema,
  recuperarSchema,
  definirSenhaSchema,
  ConflitoUsuario,
  TokenInvalido,
  type UsuarioResumo,
  type CodigoPerfil,
} from "../domain/usuarios";

export type { Solicitante } from "../../../shared/auth/policies/servidor";
import { autorizar, type Solicitante } from "../../../shared/auth/policies/servidor";
import {
  filtroUsuarios,
  contextoCriacao,
  validarAtributosEscrita,
} from "../../../shared/auth/policies/filtros";
import { selecaoPrisma } from "../../../shared/auth/policies/projecoes";
import { exportarCsv } from "../../../shared/auth/policies/csv";
export async function serializarAdministracao(tx: Prisma.TransactionClient) {
  await tx.$queryRaw`SELECT true AS bloqueado FROM pg_advisory_xact_lock(729006101)`;
}
export async function exigirAdmin(tx: Prisma.TransactionClient, ator: Solicitante) {
  return autorizar(tx, ator, "usuarios", "ler");
}
const selecao = {
  id: true,
  nome: true,
  email: true,
  ativo: true,
  senhaHash: true,
  desativadoEm: true,
  versao: true,
  perfis: { select: { perfil: { select: { codigo: true } } } },
  profissional: {
    select: { habilitacoes: { where: { ativo: true }, select: { especialidade: true } } },
  },
} as const;
function resumo(u: Prisma.UsuarioGetPayload<{ select: typeof selecao }>): UsuarioResumo {
  return {
    id: u.id,
    nome: u.nome,
    email: u.email,
    ativo: u.ativo,
    podeAtivar: u.senhaHash !== null,
    situacao: u.ativo
      ? "ativo"
      : u.senhaHash === null && u.desativadoEm === null
        ? "pendente"
        : "inativo",
    perfis: u.perfis.map((p) => p.perfil.codigo).sort(),
    habilitacoes: u.profissional?.habilitacoes.map((h) => h.especialidade) ?? [],
    versao: u.versao,
  };
}
async function travarUsuario(tx: Prisma.TransactionClient, id: string) {
  await tx.$queryRaw`SELECT id FROM "Usuario" WHERE id = ${id}::uuid FOR UPDATE`;
}
async function emitirToken(
  tx: Prisma.TransactionClient,
  usuarioId: string,
  finalidade: "convite" | "recuperacao",
  agora: Date,
) {
  await tx.tokenAcesso.updateMany({
    where: { usuarioId, utilizadoEm: null, invalidadoEm: null },
    data: { invalidadoEm: agora },
  });
  const usuario = await tx.usuario.findUniqueOrThrow({ where: { id: usuarioId } });
  const token = randomBytes(32).toString("base64url");
  const registro = await tx.tokenAcesso.create({
    data: {
      usuarioId,
      hash: createHash("sha256").update(token).digest("hex"),
      finalidade,
      versaoCredenciais: usuario.versaoCredenciais,
      emitidoEm: agora,
      expiraEm: new Date(
        agora.getTime() + (finalidade === "convite" ? 24 * 60 * 60_000 : 30 * 60_000),
      ),
    },
  });
  return { registro, token, email: usuario.email };
}
export function criarGestaoUsuarios(
  banco: PrismaClient,
  opcoes: { secret: string; origem: string; transporte: TransporteAcesso; agora?: () => Date },
) {
  const agora = opcoes.agora ?? (() => new Date());
  async function entregar(emissao: Awaited<ReturnType<typeof emitirToken>>) {
    try {
      await opcoes.transporte.enviar({
        destinatario: emissao.email,
        finalidade: emissao.registro.finalidade,
        expiraEm: emissao.registro.expiraEm,
        link: `${opcoes.origem}/definir-senha#token=${emissao.token}`,
      });
    } catch {
      await banco.tokenAcesso.updateMany({
        where: { id: emissao.registro.id, utilizadoEm: null, invalidadoEm: null },
        data: { invalidadoEm: agora() },
      });
      throw new Error("Entrega de acesso indisponível.");
    }
  }
  return {
    async listar(ator: Solicitante, depois?: string) {
      if (depois) z.uuid().parse(depois);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "usuarios", "listar");
        const usuarios = await tx.usuario.findMany({
          where: filtroUsuarios(escopo, depois ? { id: { gt: depois } } : {}),
          orderBy: { id: "asc" },
          take: 51,
          select: selecao,
        });
        return {
          usuarios: usuarios.slice(0, 50).map(resumo),
          proximo: usuarios.length > 50 ? usuarios[49].id : null,
        };
      });
    },
    async consultar(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "usuarios", "ler");
        const u = await tx.usuario.findFirst({
          where: filtroUsuarios(escopo, { id }),
          select: selecao,
        });
        return u ? resumo(u) : null;
      });
    },
    async exportar(ator: Solicitante) {
      return banco.$transaction(async (tx) => {
        const escopo = await autorizar(tx, ator, "usuarios", "exportar");
        const registros = await tx.usuario.findMany({
          where: filtroUsuarios(escopo),
          select: selecaoPrisma(escopo),
          orderBy: { id: "asc" },
          take: 501,
        });
        if (registros.length > 500)
          throw new ConflitoUsuario(
            "A exportação excede 500 usuários. Divida o escopo antes de exportar.",
          );
        return exportarCsv(escopo, registros);
      });
    },
    async convidar(ator: Solicitante, entrada: unknown) {
      const dados = conviteSchema.parse(entrada);
      const emissao = await banco.$transaction(async (tx) => {
        await serializarAdministracao(tx);
        const escopo = await autorizar(tx, ator, "usuarios", "criar");
        validarAtributosEscrita(escopo, dados);
        await opcoes.transporte.preparar();
        if (await tx.usuario.findUnique({ where: { email: dados.email }, select: { id: true } }))
          throw new ConflitoUsuario("Já existe uma conta com esse e-mail.");
        const perfis = await tx.perfil.findMany({ where: { codigo: { in: dados.perfis } } });
        if (perfis.length !== dados.perfis.length)
          throw new ConflitoUsuario("Catálogo de perfis indisponível.");
        const u = await tx.usuario.create({
          data: { ...contextoCriacao(escopo), nome: dados.nome, email: dados.email },
        });
        await tx.usuarioPerfil.createMany({
          data: perfis.map((p) => ({ usuarioId: u.id, perfilId: p.id })),
        });
        if (dados.perfis.some((p) => p === "psicologo" || p === "fisioterapeuta"))
          await tx.profissional.create({
            data: { usuarioId: u.id, clinicaId: ator.clinicaId, nome: dados.nome },
          });
        return emitirToken(tx, u.id, "convite", agora());
      });
      await entregar(emissao);
      return banco.$transaction(async (tx) => {
        const leitura = await autorizar(tx, ator, "usuarios", "ler");
        return resumo(
          await tx.usuario.findFirstOrThrow({
            where: filtroUsuarios(leitura, { id: emissao.registro.usuarioId }),
            select: selecao,
          }),
        );
      });
    },
    async reenviarConvite(ator: Solicitante, id: string) {
      z.uuid().parse(id);
      const emissao = await banco.$transaction(async (tx) => {
        await serializarAdministracao(tx);
        const escopo = await autorizar(tx, ator, "usuarios", "alterar");
        await opcoes.transporte.preparar();
        await travarUsuario(tx, id);
        const u = await tx.usuario.findFirst({ where: filtroUsuarios(escopo, { id }) });
        if (!u || u.senhaHash !== null || u.ativo)
          throw new ConflitoUsuario("Somente contas sem senha podem receber um convite.");
        if (u.desativadoEm)
          await tx.usuario.update({
            where: { id },
            data: { desativadoEm: null, versao: { increment: 1 } },
          });
        return emitirToken(tx, id, "convite", agora());
      });
      await entregar(emissao);
      return banco.$transaction(async (tx) => {
        const leitura = await autorizar(tx, ator, "usuarios", "ler");
        return resumo(
          await tx.usuario.findFirstOrThrow({
            where: filtroUsuarios(leitura, { id }),
            select: selecao,
          }),
        );
      });
    },
    async alterar(ator: Solicitante, id: string, entrada: unknown) {
      z.uuid().parse(id);
      const dados = alterarUsuarioSchema.parse(entrada);
      return banco.$transaction(async (tx) => {
        await serializarAdministracao(tx);
        const escopo = await autorizar(tx, ator, "usuarios", "alterar");
        validarAtributosEscrita(escopo, dados);
        await travarUsuario(tx, id);
        const u = await tx.usuario.findFirst({
          where: filtroUsuarios(escopo, { id }),
          select: selecao,
        });
        if (!u || u.versao !== dados.versao)
          throw new ConflitoUsuario("A conta foi alterada. Atualize a lista antes de salvar.");
        const perfisAtuais = u.perfis.map((p) => p.perfil.codigo);
        const novosPerfis: CodigoPerfil[] = dados.perfis ?? perfisAtuais;
        if (dados.ativo === true && !u.senhaHash)
          throw new ConflitoUsuario("Defina a senha pelo convite antes de ativar a conta.");
        if (
          u.ativo &&
          perfisAtuais.includes("admin") &&
          (dados.ativo === false || !novosPerfis.includes("admin"))
        ) {
          const total = await tx.usuario.count({
            where: {
              clinicaId: ator.clinicaId,
              ativo: true,
              perfis: { some: { perfil: { codigo: "admin" } } },
            },
          });
          if (total <= 1) throw new ConflitoUsuario("Mantenha pelo menos um administrador ativo.");
        }
        await tx.usuario.update({
          where: { id, AND: [filtroUsuarios(escopo)] },
          data: {
            ...(dados.nome !== undefined ? { nome: dados.nome } : {}),
            ...(dados.ativo !== undefined
              ? { ativo: dados.ativo, desativadoEm: dados.ativo ? null : agora() }
              : {}),
            versao: { increment: 1 },
          },
        });
        if (dados.nome !== undefined) {
          await tx.profissional.updateMany({
            where: { usuarioId: id, clinicaId: ator.clinicaId },
            data: { nome: dados.nome, versao: { increment: 1 } },
          });
        }
        if (dados.perfis) {
          await tx.usuarioPerfil.deleteMany({
            where: { usuarioId: id, perfil: { codigo: { notIn: novosPerfis } } },
          });
          const adicionar = novosPerfis.filter((p) => !perfisAtuais.includes(p));
          const perfis = await tx.perfil.findMany({ where: { codigo: { in: adicionar } } });
          await tx.usuarioPerfil.createMany({
            data: perfis.map((p) => ({ usuarioId: id, perfilId: p.id })),
          });
        }
        if (
          novosPerfis.some((p) => p === "psicologo" || p === "fisioterapeuta") &&
          !(await tx.profissional.findUnique({ where: { usuarioId: id }, select: { id: true } }))
        )
          await tx.profissional.create({
            data: { usuarioId: id, clinicaId: ator.clinicaId, nome: dados.nome ?? u.nome },
          });
        if (dados.habilitacao) {
          const h = dados.habilitacao;
          const perfil = h.especialidade === "psicologia" ? "psicologo" : "fisioterapeuta";
          if (!novosPerfis.includes(perfil))
            throw new ConflitoUsuario("A habilitação exige o perfil clínico correspondente.");
          let profissional = await tx.profissional.findUnique({ where: { usuarioId: id } });
          if (profissional && (profissional.clinicaId !== ator.clinicaId || !profissional.ativo))
            throw new ConflitoUsuario("Profissional inativo ou de outra clínica.");
          if (!profissional) {
            profissional = await tx.profissional.create({
              data: { usuarioId: id, clinicaId: ator.clinicaId, nome: dados.nome ?? u.nome },
            });
          }
          if (
            await tx.habilitacaoProfissional.findFirst({
              where: { profissionalId: profissional.id, especialidade: h.especialidade },
            })
          )
            throw new ConflitoUsuario("Habilitação já cadastrada. Atualize a equipe.");
          await tx.habilitacaoProfissional.create({
            data: { profissionalId: profissional.id, ...h },
          });
        }
        // A própria alteração pode revogar o ator. Retornar apenas o alvo já autorizado e bloqueado.
        return resumo(
          await tx.usuario.findFirstOrThrow({
            where: { id, clinicaId: escopo.clinicaId },
            select: selecao,
          }),
        );
      });
    },
    async recuperar(entrada: unknown, origem: string) {
      const { email } = recuperarSchema.parse(entrada);
      if (
        !(await consumirLimites(
          banco,
          opcoes.secret,
          [
            { chave: `recuperar:conta:${email}`, maximo: 3 },
            { chave: `recuperar:origem:${origem}`, maximo: 20 },
          ],
          agora(),
        ))
      )
        return;
      await opcoes.transporte.preparar();
      const usuario = await banco.usuario.findUnique({ where: { email }, select: { id: true } });
      if (!usuario) return;
      const emissao = await banco.$transaction(async (tx) => {
        await travarUsuario(tx, usuario.id);
        const u = await tx.usuario.findUnique({
          where: { id: usuario.id },
          include: { clinica: true },
        });
        if (!u?.ativo || !u.senhaHash || u.desativadoEm || !u.clinica.ativa) return null;
        return emitirToken(tx, u.id, "recuperacao", agora());
      });
      if (emissao) await entregar(emissao);
    },
    async definirSenha(entrada: unknown, origem: string) {
      const dados = definirSenhaSchema.parse(entrada);
      if (
        !(await consumirLimites(
          banco,
          opcoes.secret,
          [{ chave: `definir:origem:${origem}`, maximo: 20 }],
          agora(),
        ))
      )
        throw new TokenInvalido();
      const hashToken = createHash("sha256").update(dados.token).digest("hex");
      const inicial = await banco.tokenAcesso.findUnique({ where: { hash: hashToken } });
      if (!inicial || inicial.utilizadoEm || inicial.invalidadoEm || inicial.expiraEm <= agora())
        throw new TokenInvalido();
      const senhaHash = await gerarHashSenha(dados.senha);
      await banco.$transaction(async (tx) => {
        await travarUsuario(tx, inicial.usuarioId);
        const t = await tx.tokenAcesso.findUnique({
          where: { hash: hashToken },
          include: { usuario: { include: { clinica: true } } },
        });
        const instante = agora();
        if (
          !t ||
          t.utilizadoEm ||
          t.invalidadoEm ||
          t.expiraEm <= instante ||
          t.emitidoEm > instante ||
          t.versaoCredenciais !== t.usuario.versaoCredenciais ||
          t.usuario.desativadoEm ||
          !t.usuario.clinica.ativa
        )
          throw new TokenInvalido();
        if (
          t.finalidade === "convite"
            ? t.usuario.senhaHash !== null || t.usuario.ativo
            : !t.usuario.ativo || !t.usuario.senhaHash
        )
          throw new TokenInvalido();
        const uso = await tx.tokenAcesso.updateMany({
          where: { id: t.id, utilizadoEm: null, invalidadoEm: null, expiraEm: { gt: instante } },
          data: { utilizadoEm: instante },
        });
        if (uso.count !== 1) throw new TokenInvalido();
        await tx.usuario.update({
          where: { id: t.usuarioId },
          data: { senhaHash, ativo: true, desativadoEm: null, versao: { increment: 1 } },
        });
      });
    },
  };
}
