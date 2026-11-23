import type { criarConsultaRepasseProprio } from "@/modules/financeiro/application/repasses/proprio";
type Consulta = ReturnType<typeof criarConsultaRepasseProprio>;
export type Saldo = Awaited<ReturnType<Consulta["saldo"]>>;
export type Historico = Awaited<ReturnType<Consulta["historico"]>>;
export const bloqueios = {
  apuracao_desatualizada:
    "Houve alteração após a última apuração. Peça ao financeiro que atualize a conferência.",
  base_incompativel:
    "Uma base precisa de conferência específica. Consulte o financeiro da clínica.",
  limite_composicao:
    "A composição do saldo exige tratamento específico pelo financeiro da clínica.",
};
export const estados = {
  sem_saldo: "Nenhum valor pendente nas apurações registradas.",
  a_pagar: "Valor apurado pendente de registro de pagamento pela clínica.",
  compensacao_necessaria:
    "Há ajustes negativos a conferir com o financeiro antes de uma nova liquidação.",
  compensacao_sem_pagamento:
    "Créditos e ajustes se anulam. A compensação ainda depende de registro pelo financeiro.",
  credito_a_compensar:
    "Os ajustes superam os créditos atuais. Consulte o financeiro sobre a compensação futura.",
  limite_excedido: "O total apurado exige tratamento específico pelo financeiro.",
};
