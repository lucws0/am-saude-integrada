/** Namespace reservado ao seed v1; nenhum dado real ou senha padrão. */
export const CLINICA_FICTICIA_ID = "10000000-0000-4000-8000-000000000001";
export const MARCADOR_SEED = "clinica-ficticia-v1";
export const CONTAS_FICTICIAS = [
  {
    id: "10000000-0000-4000-8000-000000000010",
    nome: "Recepção Fictícia",
    email: "recepcao@am-ficticio.invalid",
    perfil: "recepcao",
  },
  {
    id: "10000000-0000-4000-8000-000000000011",
    nome: "Financeiro Fictício",
    email: "financeiro@am-ficticio.invalid",
    perfil: "financeiro",
  },
  {
    id: "10000000-0000-4000-8000-000000000012",
    nome: "Psicóloga Fictícia",
    email: "psicologo@am-ficticio.invalid",
    perfil: "psicologo",
  },
  {
    id: "10000000-0000-4000-8000-000000000013",
    nome: "Fisioterapeuta Fictício",
    email: "fisioterapeuta@am-ficticio.invalid",
    perfil: "fisioterapeuta",
  },
] as const;
export const PROFISSIONAIS_FICTICIOS = [
  {
    id: "10000000-0000-4000-8000-000000000020",
    conta: CONTAS_FICTICIAS[2],
    especialidade: "psicologia",
    conselho: "CRP",
    numeroRegistro: "FICTICIO-PSI-001",
  },
  {
    id: "10000000-0000-4000-8000-000000000021",
    conta: CONTAS_FICTICIAS[3],
    especialidade: "fisioterapia",
    conselho: "CREFITO",
    numeroRegistro: "FICTICIO-FISIO-001",
  },
] as const;
export const SALAS_FICTICIAS = [
  { id: "10000000-0000-4000-8000-000000000030", nome: "Sala Fictícia 01" },
  { id: "10000000-0000-4000-8000-000000000031", nome: "Sala Fictícia 02" },
] as const;
