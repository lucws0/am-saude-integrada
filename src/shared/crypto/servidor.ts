import "server-only";
import { obterBanco } from "../database/client";
import { carregarChaveiro } from "./campos";
import { criarProtecaoClinica } from "./operacoes";

/** Construção tardia: login e gestão não dependem da chave clínica. */
export function obterProtecaoClinica() {
  return criarProtecaoClinica(obterBanco(), carregarChaveiro());
}
