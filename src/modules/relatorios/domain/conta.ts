import { z } from "zod";
import { periodoDashboardSchema } from "./dashboard";

export const contaRelatoriosSchema = z.strictObject({
  expectedUserId: z.uuid().transform((v) => v.toLowerCase()),
});
// Transporte separado do contrato puro de período; identidade nunca vira filtro de dados.
export const dashboardHttpSchema = periodoDashboardSchema.safeExtend({
  expectedUserId: contaRelatoriosSchema.shape.expectedUserId,
});
