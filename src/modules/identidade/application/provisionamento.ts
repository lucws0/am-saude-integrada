import type { PrismaClient } from "../../../shared/database/generated/prisma/client";
import { gerarHashSenha } from "../../../shared/auth/senhas";
import { provisionarSchema, ConflitoUsuario } from "../domain/usuarios";
import { serializarAdministracao } from "./usuarios";

/** Somente operação explícita de terminal; não expor em handler/action. */
export async function provisionarPrimeiroAdmin(
  banco: PrismaClient,
  entrada: unknown,
  confirmado: boolean,
) {
  if (!confirmado)
    throw new Error("Confirmação explícita do primeiro administrador é obrigatória.");
  const dados = provisionarSchema.parse(entrada);
  const senhaHash = await gerarHashSenha(dados.senha);
  return banco.$transaction(async (tx) => {
    await serializarAdministracao(tx);
    if (await tx.usuarioPerfil.count({ where: { perfil: { codigo: "admin" } } }))
      throw new ConflitoUsuario(
        "Já existe administrador. Use a gestão de usuários ou recuperação de acesso.",
      );
    if (await tx.usuario.findUnique({ where: { email: dados.email }, select: { id: true } }))
      throw new ConflitoUsuario(
        "O e-mail já pertence a uma conta. Não será elevada automaticamente.",
      );
    let clinica = await tx.clinica.findFirst();
    if (!clinica) clinica = await tx.clinica.create({ data: { nome: dados.nomeClinica } });
    if (!clinica.ativa) throw new ConflitoUsuario("A clínica está inativa.");
    const perfil = await tx.perfil.findUniqueOrThrow({ where: { codigo: "admin" } });
    const usuario = await tx.usuario.create({
      data: { clinicaId: clinica.id, nome: dados.nome, email: dados.email, senhaHash, ativo: true },
    });
    await tx.usuarioPerfil.create({ data: { usuarioId: usuario.id, perfilId: perfil.id } });
    return { id: usuario.id };
  });
}
