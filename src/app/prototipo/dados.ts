// Fixtures visuais de T-0.4; não representam modelos ou políticas de domínio.
export const perfis = {
  admin: "Administração",
  recepcao: "Recepção",
  psicologo: "Psicólogo",
  fisioterapeuta: "Fisioterapeuta",
  financeiro: "Financeiro",
} as const;
export type PerfilDemo = keyof typeof perfis;
export type TelaDemo =
  "agenda" | "pacientes" | "prontuario" | "financeiro" | "indicadores" | "relatorios" | "usuarios";
export const titulos: Record<TelaDemo, string> = {
  agenda: "Agenda",
  pacientes: "Pacientes",
  prontuario: "Prontuário",
  financeiro: "Financeiro",
  indicadores: "Visão geral",
  relatorios: "Relatórios",
  usuarios: "Equipe e permissões",
};
export const navegacao: Record<PerfilDemo, TelaDemo[]> = {
  admin: ["indicadores", "agenda", "pacientes", "financeiro", "relatorios", "usuarios"],
  recepcao: ["agenda", "pacientes", "financeiro", "relatorios"],
  psicologo: ["agenda", "pacientes", "prontuario", "financeiro", "indicadores", "relatorios"],
  fisioterapeuta: ["agenda", "pacientes", "prontuario", "financeiro", "indicadores", "relatorios"],
  financeiro: ["financeiro", "pacientes", "agenda", "indicadores", "relatorios"],
};
export const profissionais = ["Clara Martins", "Lucas Almeida"] as const;
export const dias = [
  { numero: 2, nome: "Seg", longo: "Segunda-feira" },
  { numero: 3, nome: "Ter", longo: "Terça-feira" },
  { numero: 4, nome: "Qua", longo: "Quarta-feira" },
  { numero: 5, nome: "Qui", longo: "Quinta-feira" },
  { numero: 6, nome: "Sex", longo: "Sexta-feira" },
];
export const sessoes = [
  {
    id: "demo-1",
    dia: 3,
    inicio: "08:00",
    fim: "08:50",
    paciente: "Marina Costa",
    profissional: "Clara Martins",
    servico: "Psicoterapia",
    sala: "Sala 01",
    status: "Confirmado",
    recorrente: true,
  },
  {
    id: "demo-2",
    dia: 3,
    inicio: "09:00",
    fim: "09:50",
    paciente: "Rafael Lima",
    profissional: "Lucas Almeida",
    servico: "Fisioterapia",
    sala: "Sala 02",
    status: "Agendado",
    recorrente: false,
  },
  {
    id: "demo-3",
    dia: 3,
    inicio: "10:00",
    fim: "10:50",
    paciente: "Beatriz Santos",
    profissional: "Clara Martins",
    servico: "Psicoterapia",
    sala: "Online",
    status: "Agendado",
    recorrente: true,
  },
  {
    id: "demo-4",
    dia: 3,
    inicio: "11:00",
    fim: "11:50",
    paciente: "Pedro Oliveira",
    profissional: "Lucas Almeida",
    servico: "Fisioterapia",
    sala: "Sala 02",
    status: "Confirmado",
    recorrente: true,
  },
  {
    id: "demo-5",
    dia: 4,
    inicio: "09:00",
    fim: "09:50",
    paciente: "Marina Costa",
    profissional: "Clara Martins",
    servico: "Psicoterapia",
    sala: "Sala 01",
    status: "Agendado",
    recorrente: false,
  },
  {
    id: "demo-6",
    dia: 5,
    inicio: "14:00",
    fim: "14:50",
    paciente: "Rafael Lima",
    profissional: "Lucas Almeida",
    servico: "Fisioterapia",
    sala: "Sala 02",
    status: "Confirmado",
    recorrente: true,
  },
];
export type SessaoDemo = (typeof sessoes)[number];
