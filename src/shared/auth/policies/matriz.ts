import { z } from "zod";
import { CODIGOS_PERFIL } from "../../../modules/identidade/domain/perfis";
import type { CodigoPerfil } from "../../../modules/identidade/domain/perfis";
import { AcessoNegado } from "./erros";

export const ACOES = ["ler", "listar", "criar", "alterar", "exportar"] as const;
export type Acao = (typeof ACOES)[number];
export const RECURSOS = [
  "usuarios",
  "perfilProprio",
  "pacienteAdministrativo",
  "pacienteCobranca",
  "agenda",
  "agendaCobranca",
  "fisioterapia",
  "registroPsicologico",
  "notaPrivada",
  "financeiro",
  "recebimento",
  "recibo",
  "repasse",
  "producaoProfissional",
  "relatorioOperacional",
  "relatorioFinanceiro",
  "relatorioProprio",
  "solicitacaoTitular",
] as const;
export type Recurso = (typeof RECURSOS)[number];
export type Especialidade = "psicologia" | "fisioterapia";
export type SujeitoAcesso = Readonly<{
  usuarioId: string;
  clinicaId: string;
  ativo: boolean;
  clinicaAtiva: boolean;
  versaoCredenciais: number;
  perfis: readonly CodigoPerfil[];
  profissional: Readonly<{
    id: string;
    clinicaId: string;
    ativo: boolean;
    especialidades: readonly Especialidade[];
  }> | null;
}>;
export type Escopo = Readonly<{
  recurso: Recurso;
  acao: Acao;
  clinicaId: string;
  usuarioId: string;
  versaoCredenciais: number;
  perfisExigidos: readonly CodigoPerfil[];
  profissionalId?: string;
  especialidades: readonly Especialidade[];
  vinculo: boolean;
  proprioUsuario: boolean;
  proprioProfissional: boolean;
  autoria: boolean;
}>;
const emitidos = new WeakSet<object>();
const consulta = new Set<Acao>(["ler", "listar", "exportar"]);

/** Decisão pura. Em produção o sujeito é carregado pelo autorizador do servidor. */
export function definirEscopo(
  sujeito: SujeitoAcesso,
  recurso: unknown,
  acao: unknown,
): Escopo | null {
  if (
    !z.uuid().safeParse(sujeito.usuarioId).success ||
    !z.uuid().safeParse(sujeito.clinicaId).success ||
    !sujeito.perfis.every((p) => CODIGOS_PERFIL.includes(p)) ||
    (sujeito.profissional && !z.uuid().safeParse(sujeito.profissional.id).success)
  )
    return null;
  if (
    !sujeito.ativo ||
    !sujeito.clinicaAtiva ||
    !Number.isInteger(sujeito.versaoCredenciais) ||
    sujeito.versaoCredenciais < 1 ||
    !RECURSOS.includes(recurso as Recurso) ||
    !ACOES.includes(acao as Acao)
  )
    return null;
  const r = recurso as Recurso;
  const a = acao as Acao;
  const tem = (...perfis: CodigoPerfil[]) => perfis.some((p) => sujeito.perfis.includes(p));
  const p = sujeito.profissional;
  const especialidades: Especialidade[] =
    p?.ativo && p.clinicaId === sujeito.clinicaId
      ? [
          ...(tem("psicologo") && p.especialidades.includes("psicologia")
            ? ["psicologia" as const]
            : []),
          ...(tem("fisioterapeuta") && p.especialidades.includes("fisioterapia")
            ? ["fisioterapia" as const]
            : []),
        ]
      : [];
  function emitir(
    perfis: CodigoPerfil[],
    restricoes: Partial<
      Pick<Escopo, "vinculo" | "proprioUsuario" | "proprioProfissional" | "autoria">
    > = {},
    clinicas: Especialidade[] = [],
  ): Escopo {
    const escopo: Escopo = Object.freeze({
      recurso: r,
      acao: a,
      clinicaId: sujeito.clinicaId,
      usuarioId: sujeito.usuarioId,
      versaoCredenciais: sujeito.versaoCredenciais,
      perfisExigidos: Object.freeze(perfis.filter((perfil) => sujeito.perfis.includes(perfil))),
      especialidades: Object.freeze(clinicas),
      ...(clinicas.length ? { profissionalId: p!.id } : {}),
      vinculo: false,
      proprioUsuario: false,
      proprioProfissional: false,
      autoria: false,
      ...restricoes,
    });
    emitidos.add(escopo);
    return escopo;
  }
  function clinico(especialidade?: Especialidade, restricoes: Parameters<typeof emitir>[1] = {}) {
    const habilitadas = especialidade
      ? especialidades.filter((e) => e === especialidade)
      : especialidades;
    if (!habilitadas.length) return null;
    return emitir(
      habilitadas.map((e) => (e === "psicologia" ? "psicologo" : "fisioterapeuta")),
      restricoes,
      habilitadas,
    );
  }
  switch (r) {
    case "usuarios":
      return tem("admin") ? emitir(["admin"]) : null;
    case "perfilProprio":
      return a === "ler" && sujeito.perfis.length
        ? emitir([...sujeito.perfis], { proprioUsuario: true })
        : null;
    case "pacienteAdministrativo":
      if (tem("admin", "recepcao")) return emitir(["admin", "recepcao"]);
      return a === "ler" || a === "listar" ? clinico(undefined, { vinculo: true }) : null;
    case "pacienteCobranca":
      return (a === "ler" || a === "listar") && tem("admin", "recepcao", "financeiro")
        ? emitir(["admin", "recepcao", "financeiro"])
        : null;
    case "agenda":
      if (tem("admin", "recepcao")) return emitir(["admin", "recepcao"]);
      return clinico(undefined, { proprioProfissional: true });
    case "agendaCobranca":
      return (a === "ler" || a === "listar") && tem("admin", "recepcao", "financeiro")
        ? emitir(["admin", "recepcao", "financeiro"])
        : null;
    case "notaPrivada":
    case "registroPsicologico":
      return clinico("psicologia", { vinculo: true, autoria: true });
    case "fisioterapia":
      return clinico("fisioterapia", { vinculo: true, autoria: a === "criar" || a === "alterar" });
    case "financeiro":
    case "repasse":
      return tem("admin", "financeiro") ? emitir(["admin", "financeiro"]) : null;
    case "recebimento":
      return (a === "ler" || a === "listar" || a === "criar") &&
        tem("admin", "recepcao", "financeiro")
        ? emitir(["admin", "recepcao", "financeiro"])
        : null;
    case "recibo":
      return a !== "alterar" && tem("admin", "recepcao", "financeiro")
        ? emitir(["admin", "recepcao", "financeiro"])
        : null;
    case "producaoProfissional":
    case "relatorioProprio":
      return consulta.has(a) ? clinico(undefined, { proprioProfissional: true }) : null;
    case "relatorioOperacional":
      return consulta.has(a) && tem("admin", "recepcao") ? emitir(["admin", "recepcao"]) : null;
    case "relatorioFinanceiro":
      return consulta.has(a) && tem("admin", "financeiro") ? emitir(["admin", "financeiro"]) : null;
    case "solicitacaoTitular":
      return (a === "ler" || a === "listar" || a === "criar") && tem("admin", "recepcao")
        ? emitir(["admin", "recepcao"])
        : null;
    default:
      return null;
  }
}
export function validarEscopo(escopo: Escopo) {
  if (!escopo || !emitidos.has(escopo)) throw new AcessoNegado();
}

/** O tipo de recurso é fixado pelo repositório, nunca por um parâmetro do cliente. */
export function validarRecurso(escopo: Escopo, esperado: Recurso) {
  validarEscopo(escopo);
  if (escopo.recurso !== esperado) throw new AcessoNegado();
}

export function validarAcao(escopo: Escopo, esperada: Acao) {
  validarEscopo(escopo);
  if (escopo.acao !== esperada) throw new AcessoNegado();
}
