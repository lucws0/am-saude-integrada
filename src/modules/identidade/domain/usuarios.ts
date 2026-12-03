import { z } from "zod";
import { senhaValida } from "../../../shared/auth/politica-senha";
import { CODIGOS_PERFIL } from "./perfis";
import { habilitacaoSchema } from "./dados";
export { CODIGOS_PERFIL, PERFIS_DISPONIVEIS } from "./perfis";
export type { CodigoPerfil, UsuarioResumo } from "./perfis";
const nome = z.string().trim().min(2).max(150);
const mensagemSenha = "Use de 8 a 128 caracteres, com ao menos uma letra maiúscula e um símbolo.";
export const emailSchema = z.string().trim().toLowerCase().pipe(z.email().max(254));
const perfis = z
  .array(z.enum(CODIGOS_PERFIL))
  .min(1)
  .max(5)
  .refine((v) => new Set(v).size === v.length, "Não repita perfis");
export const conviteSchema = z.strictObject({ nome, email: emailSchema, perfis });
export const alterarUsuarioSchema = z
  .strictObject({
    nome: nome.optional(),
    ativo: z.boolean().optional(),
    perfis: perfis.optional(),
    habilitacao: habilitacaoSchema.optional(),
    versao: z.number().int().positive(),
  })
  .refine(
    (v) =>
      v.nome !== undefined ||
      v.ativo !== undefined ||
      v.perfis !== undefined ||
      v.habilitacao !== undefined,
  );
export const tokenSchema = z.string().regex(/^[A-Za-z0-9_-]{43}$/);
export const definirSenhaSchema = z
  .strictObject({
    token: tokenSchema,
    senha: z.string().refine(senhaValida, mensagemSenha),
    confirmacao: z.string(),
  })
  .refine((v) => v.senha === v.confirmacao, {
    path: ["confirmacao"],
    message: "As senhas devem ser iguais.",
  });
export const recuperarSchema = z.strictObject({ email: emailSchema });
export const provisionarSchema = z.strictObject({
  nome,
  email: emailSchema,
  nomeClinica: nome,
  senha: z.string().refine(senhaValida, mensagemSenha),
});
export { AcessoNegado } from "../../../shared/auth/policies/erros";
export class ConflitoUsuario extends Error {}
export class TokenInvalido extends Error {
  constructor() {
    super("Link inválido, expirado ou já utilizado. Solicite um novo acesso.");
  }
}
