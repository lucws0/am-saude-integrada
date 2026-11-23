import { Prisma } from "../../database/generated/prisma/client";
import {
  validarEscopo,
  validarRecurso,
  validarAcao,
  type Acao,
  type Recurso,
  type Escopo,
} from "./matriz";
import { AcessoNegado } from "./erros";
import { CAMPOS } from "./projecoes";

function base(escopo: Escopo) {
  validarEscopo(escopo);
  const profissional = escopo.profissionalId
    ? Prisma.sql`AND EXISTS (
    SELECT 1 FROM "Profissional" prof JOIN "HabilitacaoProfissional" h ON h."profissionalId" = prof.id
    WHERE prof.id = ${escopo.profissionalId}::uuid AND prof."usuarioId" = u.id AND prof."clinicaId" = ${escopo.clinicaId}::uuid AND prof.ativo AND h.ativo
      AND h.especialidade::text IN (${Prisma.join(escopo.especialidades)})
      AND ((h.especialidade = 'psicologia' AND h.conselho = 'CRP') OR (h.especialidade = 'fisioterapia' AND h.conselho = 'CREFITO'))
  )`
    : Prisma.empty;
  return Prisma.sql`r."clinicaId" = ${escopo.clinicaId}::uuid AND EXISTS (
    SELECT 1 FROM "Usuario" u JOIN "Clinica" c ON c.id = u."clinicaId"
    WHERE u.id = ${escopo.usuarioId}::uuid AND u."clinicaId" = ${escopo.clinicaId}::uuid AND u.ativo AND u."desativadoEm" IS NULL AND c.ativa AND u."versaoCredenciais" = ${escopo.versaoCredenciais}
      AND EXISTS (SELECT 1 FROM "UsuarioPerfil" up JOIN "Perfil" perfil ON perfil.id = up."perfilId" WHERE up."usuarioId" = u.id AND perfil.codigo::text IN (${Prisma.join(escopo.perfisExigidos)}))
      ${profissional}
  )`;
}
function vinculo(escopo: Escopo, instante: Date, pacienteRaiz: boolean) {
  const paciente = pacienteRaiz ? Prisma.sql`r.id` : Prisma.sql`r."pacienteId"`;
  return Prisma.sql`EXISTS (
    SELECT 1 FROM "Paciente" p JOIN "VinculoAssistencial" v ON v."pacienteId" = p.id
    WHERE p.id = ${paciente} AND p."clinicaId" = ${escopo.clinicaId}::uuid AND v."clinicaId" = ${escopo.clinicaId}::uuid
      AND v."profissionalId" = ${escopo.profissionalId}::uuid AND v.ativo AND v.finalidade = 'assistencia'
      AND v."iniciaEm" <= ${instante} AND (v."encerraEm" IS NULL OR v."encerraEm" > ${instante})
  )`;
}
/** Fragmento parametrizado. O repositório usa alias fixo r e nunca recebe SQL do navegador. */
export function predicadoSql(
  escopo: Escopo,
  recursoEsperado: Recurso,
  acaoEsperada: Acao,
  instante = new Date(),
) {
  validarRecurso(escopo, recursoEsperado);
  validarAcao(escopo, acaoEsperada);
  validarEscopo(escopo);
  if (!Number.isFinite(instante.getTime())) throw new AcessoNegado();
  const partes = [base(escopo)];
  if (escopo.proprioUsuario) partes.push(Prisma.sql`r.id = ${escopo.usuarioId}::uuid`);
  if (escopo.proprioProfissional)
    partes.push(Prisma.sql`r."profissionalId" = ${escopo.profissionalId}::uuid`);
  if (escopo.autoria)
    partes.push(
      Prisma.sql`r."autorUsuarioId" = ${escopo.usuarioId}::uuid AND r."autorProfissionalId" = ${escopo.profissionalId}::uuid`,
    );
  if (escopo.vinculo)
    partes.push(vinculo(escopo, instante, escopo.recurso === "pacienteAdministrativo"));
  return Prisma.sql`(${Prisma.join(partes, ") AND (")})`;
}
export function referenciaPacienteSql(escopo: Escopo, id: string, instante = new Date()) {
  validarEscopo(escopo);
  if (escopo.acao !== "criar" || !escopo.vinculo) throw new AcessoNegado();
  return Prisma.sql`(${base(escopo)}) AND r.id = ${id}::uuid AND ${vinculo(escopo, instante, true)}`;
}
export function projecaoSql(escopo: Escopo) {
  validarEscopo(escopo);
  return Prisma.join(CAMPOS[escopo.recurso].map((campo) => Prisma.raw(`r."${campo}"`)));
}

const tabelas = Object.freeze({
  usuarios: "Usuario",
  perfilProprio: "Usuario",
  pacienteAdministrativo: "Paciente",
  pacienteCobranca: "Paciente",
  agenda: "Sessao",
  agendaCobranca: "Sessao",
  fisioterapia: "RegistroFisioterapia",
  registroPsicologico: "RegistroPsicologico",
  notaPrivada: "NotaPrivada",
});
/** Seleção fechada: um escopo de fisioterapia nunca escolhe a tabela de notas privadas. */
export function selecionarSql(
  escopo: Escopo,
  recursoEsperado: Recurso,
  negocio = Prisma.sql`true`,
) {
  validarRecurso(escopo, recursoEsperado);
  if (!["ler", "listar", "exportar"].includes(escopo.acao)) throw new AcessoNegado();
  if (!Object.hasOwn(tabelas, recursoEsperado)) throw new AcessoNegado();
  const tabela = tabelas[recursoEsperado as keyof typeof tabelas];
  return Prisma.sql`SELECT ${projecaoSql(escopo)} FROM ${Prisma.raw('"' + tabela + '"')} r WHERE ${predicadoSql(escopo, recursoEsperado, escopo.acao)} AND (${negocio})`;
}
