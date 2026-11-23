import { correcoesAvulsasHttp } from "@/modules/financeiro/infrastructure/correcoes-avulsas-http";
export const POST = (req: Request) => correcoesAvulsasHttp.POST(req, "sem-recebimentos");
