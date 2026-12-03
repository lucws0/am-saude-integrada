export const CODIGOS_PERFIL = [
  "admin",
  "recepcao",
  "psicologo",
  "fisioterapeuta",
  "financeiro",
] as const;
export const PERFIS_DISPONIVEIS = {
  admin: "Administrador",
  recepcao: "Recepção",
  psicologo: "Psicólogo",
  fisioterapeuta: "Fisioterapeuta",
  financeiro: "Financeiro",
};
export type CodigoPerfil = (typeof CODIGOS_PERFIL)[number];
export type UsuarioResumo = {
  id: string;
  nome: string;
  email: string;
  ativo: boolean;
  podeAtivar: boolean;
  situacao: "ativo" | "pendente" | "inativo";
  perfis: CodigoPerfil[];
  habilitacoes: ("psicologia" | "fisioterapia")[];
  versao: number;
};
