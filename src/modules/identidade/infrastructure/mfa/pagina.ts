import "server-only";
import type { Solicitante } from "../../../../shared/auth/policies/servidor";
import { obterBanco } from "../../../../shared/database/client";
import { criarConsultaEstadoMfa } from "../../application/mfa/estado";
import { cadastroMfaLiberado } from "./configuracao";
export async function prepararPaginaMfa(ator: Solicitante) {
  if (!cadastroMfaLiberado()) return { liberado: false, ativo: false };
  return { liberado: true, ...(await criarConsultaEstadoMfa(obterBanco()).conferir(ator)) };
}
