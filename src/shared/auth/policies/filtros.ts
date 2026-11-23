import type { Prisma } from "../../database/generated/prisma/client";
import { AcessoNegado } from "./erros";
import { validarEscopo, validarRecurso, validarAcao, type Recurso, type Escopo } from "./matriz";

export function filtroSujeitoAtual(escopo: Escopo): Prisma.UsuarioWhereInput {
  validarEscopo(escopo);
  return {
    id: escopo.usuarioId,
    clinicaId: escopo.clinicaId,
    ativo: true,
    desativadoEm: null,
    versaoCredenciais: escopo.versaoCredenciais,
    perfis: { some: { perfil: { codigo: { in: [...escopo.perfisExigidos] } } } },
    ...(escopo.profissionalId
      ? {
          profissional: {
            is: {
              id: escopo.profissionalId,
              clinicaId: escopo.clinicaId,
              ativo: true,
              habilitacoes: {
                some: {
                  ativo: true,
                  OR: escopo.especialidades.map((e) => ({
                    especialidade: e,
                    conselho: e === "psicologia" ? "CRP" : "CREFITO",
                  })),
                },
              },
            },
          },
        }
      : {}),
  };
}
function base(escopo: Escopo) {
  return {
    clinicaId: escopo.clinicaId,
    clinica: { is: { ativa: true, usuarios: { some: filtroSujeitoAtual(escopo) } } },
  };
}
function vinculo(escopo: Escopo, instante: Date) {
  return {
    vinculos: {
      some: {
        clinicaId: escopo.clinicaId,
        profissionalId: escopo.profissionalId,
        ativo: true,
        finalidade: "assistencia",
        iniciaEm: { lte: instante },
        OR: [{ encerraEm: null }, { encerraEm: { gt: instante } }],
      },
    },
  };
}
/** Contrato para os repositórios futuros. Filtros de negócio só são acrescentados com AND. */
function comEscopo(
  escopo: Escopo,
  negocio: Record<string, unknown> = {},
  instante = new Date(),
): Record<string, unknown> {
  validarEscopo(escopo);
  if (!Number.isFinite(instante.getTime())) throw new AcessoNegado();
  const restricoes: Record<string, unknown>[] = [base(escopo)];
  if (escopo.proprioUsuario) restricoes.push({ id: escopo.usuarioId });
  if (escopo.proprioProfissional) restricoes.push({ profissionalId: escopo.profissionalId });
  if (escopo.autoria)
    restricoes.push({
      autorUsuarioId: escopo.usuarioId,
      autorProfissionalId: escopo.profissionalId,
    });
  if (escopo.vinculo)
    restricoes.push(
      escopo.recurso === "pacienteAdministrativo"
        ? vinculo(escopo, instante)
        : { paciente: { is: { clinicaId: escopo.clinicaId, ...vinculo(escopo, instante) } } },
    );
  return { AND: [...restricoes, negocio] };
}
/** Leitura e escrita são capacidades distintas, mesmo sobre o mesmo recurso. */
export function filtroLeituraPrisma(
  escopo: Escopo,
  recursoEsperado: Recurso,
  negocio: Record<string, unknown> = {},
  instante = new Date(),
) {
  validarRecurso(escopo, recursoEsperado);
  if (!["ler", "listar", "exportar"].includes(escopo.acao)) throw new AcessoNegado();
  return comEscopo(escopo, negocio, instante);
}
export function filtroAlteracaoPrisma(
  escopo: Escopo,
  recursoEsperado: Recurso,
  negocio: Record<string, unknown> = {},
  instante = new Date(),
) {
  validarRecurso(escopo, recursoEsperado);
  validarAcao(escopo, "alterar");
  return comEscopo(escopo, negocio, instante);
}
/** Variante tipada para o módulo já persistido. */
export function filtroUsuarios(
  escopo: Escopo,
  negocio: Prisma.UsuarioWhereInput = {},
): Prisma.UsuarioWhereInput {
  validarEscopo(escopo);
  if (escopo.recurso !== "usuarios" && escopo.recurso !== "perfilProprio") throw new AcessoNegado();
  return (
    escopo.acao === "alterar"
      ? filtroAlteracaoPrisma(escopo, escopo.recurso, negocio)
      : filtroLeituraPrisma(escopo, escopo.recurso, negocio)
  ) as Prisma.UsuarioWhereInput;
}
export function referenciaPacientePrisma(escopo: Escopo, id: string, instante = new Date()) {
  validarEscopo(escopo);
  if (escopo.acao !== "criar" || !escopo.vinculo) throw new AcessoNegado();
  return { AND: [base(escopo), { id }, vinculo(escopo, instante)] };
}
export function contextoCriacao(escopo: Escopo) {
  validarEscopo(escopo);
  if (escopo.acao !== "criar") throw new AcessoNegado();
  return Object.freeze({
    clinicaId: escopo.clinicaId,
    ...(escopo.autoria
      ? { autorUsuarioId: escopo.usuarioId, autorProfissionalId: escopo.profissionalId }
      : {}),
    ...(escopo.proprioProfissional ? { profissionalId: escopo.profissionalId } : {}),
  });
}

/** Identidade, autoria e credenciais não são atributos editáveis de um recurso. */
export function validarAtributosEscrita(escopo: Escopo, dados: Record<string, unknown>) {
  validarEscopo(escopo);
  if (escopo.acao !== "criar" && escopo.acao !== "alterar") throw new AcessoNegado();
  const protegidos = [
    "id",
    "clinicaId",
    "autorUsuarioId",
    "autorProfissionalId",
    "senhaHash",
    "versaoCredenciais",
    "tokensAcesso",
    "sessoes",
  ];
  if (escopo.proprioProfissional) protegidos.push("profissionalId");
  if (
    escopo.acao === "alterar" &&
    ["notaPrivada", "registroPsicologico", "fisioterapia"].includes(escopo.recurso)
  )
    protegidos.push("pacienteId");
  if (protegidos.some((campo) => Object.hasOwn(dados, campo))) throw new AcessoNegado();
}
