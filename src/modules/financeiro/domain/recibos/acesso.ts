/** Política documental local; não amplia a matriz global nem aprova emissão. */
export const politicaAcessoRecibos = Object.freeze({
  versao: 1,
  ler: Object.freeze(["admin", "financeiro"] as const),
  declarar: Object.freeze(["admin"] as const),
  recepcao: Object.freeze({
    estado: "pendente_validacao",
    decisoes: Object.freeze(["D-15", "D-16"] as const),
  }),
});

/** Deve ser aplicada aos perfis atuais após a autorização geral do solicitante. */
export function podeAcessarRecibos(
  perfis: readonly string[],
  operacao: "ler" | "declarar",
): boolean {
  return politicaAcessoRecibos[operacao].some((perfil) => perfis.includes(perfil));
}
