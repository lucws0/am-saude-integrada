export class AcessoNegado extends Error {
  constructor(mensagem = "Você não tem permissão para esta operação.") {
    super(mensagem);
  }
}
