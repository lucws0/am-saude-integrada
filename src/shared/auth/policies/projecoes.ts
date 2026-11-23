import { AcessoNegado } from "./erros";
import { validarEscopo, type Escopo, type Recurso } from "./matriz";
export const CAMPOS = {
  usuarios: ["id", "clinicaId", "nome", "email", "ativo", "versao"],
  perfilProprio: ["id", "nome"],
  pacienteAdministrativo: [
    "id",
    "clinicaId",
    "nome",
    "nomeSocial",
    "nascimento",
    "documento",
    "telefone",
    "email",
    "situacao",
  ],
  pacienteCobranca: ["id", "nome", "nomeSocial"],
  agenda: [
    "id",
    "clinicaId",
    "pacienteId",
    "profissionalId",
    "salaId",
    "inicio",
    "fim",
    "modalidade",
    "status",
  ],
  agendaCobranca: ["id", "pacienteId", "profissionalId", "inicio", "status"],
  fisioterapia: [
    "id",
    "clinicaId",
    "pacienteId",
    "autorUsuarioId",
    "autorProfissionalId",
    "criadoEm",
    "versao",
  ],
  registroPsicologico: [
    "id",
    "clinicaId",
    "pacienteId",
    "autorUsuarioId",
    "autorProfissionalId",
    "criadoEm",
    "versao",
  ],
  notaPrivada: [
    "id",
    "clinicaId",
    "pacienteId",
    "autorUsuarioId",
    "autorProfissionalId",
    "criadoEm",
    "versao",
  ],
  financeiro: ["id", "clinicaId", "pacienteId", "valorCentavos", "vencimento", "status"],
  recebimento: ["id", "clinicaId", "pacienteId", "valorCentavos", "pagoEm", "formaPagamento"],
  recibo: ["id", "clinicaId", "pacienteId", "valorCentavos", "emitidoEm"],
  repasse: ["id", "clinicaId", "profissionalId", "valorCentavos", "competencia", "status"],
  producaoProfissional: ["id", "profissionalId", "competencia", "sessoes", "valorCentavos"],
  relatorioOperacional: ["id", "clinicaId", "competencia", "sessoes", "faltas", "ocupacao"],
  relatorioFinanceiro: ["id", "clinicaId", "competencia", "recebidoCentavos", "devidoCentavos"],
  relatorioProprio: ["id", "profissionalId", "competencia", "sessoes", "valorCentavos"],
  solicitacaoTitular: ["id", "clinicaId", "pacienteId", "tipo", "status", "criadoEm"],
} as const satisfies Record<Recurso, readonly string[]>;
for (const campos of Object.values(CAMPOS)) Object.freeze(campos);
Object.freeze(CAMPOS);
export function selecaoPrisma(escopo: Escopo): Record<string, true> {
  validarEscopo(escopo);
  return Object.fromEntries(CAMPOS[escopo.recurso].map((campo) => [campo, true]));
}
export function projetarDto(escopo: Escopo, registro: Record<string, unknown>) {
  validarEscopo(escopo);
  const dto: Record<string, string | number | boolean | null> = {};
  for (const campo of CAMPOS[escopo.recurso]) {
    const v = registro[campo];
    if (v === undefined) continue;
    if (v instanceof Date) {
      dto[campo] = v.toISOString();
      continue;
    }
    if (
      v !== null &&
      typeof v !== "string" &&
      typeof v !== "boolean" &&
      (typeof v !== "number" || !Number.isFinite(v))
    )
      throw new AcessoNegado();
    dto[campo] = v as string | number | boolean | null;
  }
  return dto;
}
