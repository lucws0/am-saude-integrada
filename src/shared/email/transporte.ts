import { criarTransporteLocal, type TransporteAcesso } from "./local";
import { criarTransporteSmtp } from "./smtp";
export function criarTransporteAcesso(ambiente: NodeJS.ProcessEnv = process.env): TransporteAcesso {
  if (ambiente.EMAIL_TRANSPORTE === "local") return criarTransporteLocal(ambiente);
  if (ambiente.EMAIL_TRANSPORTE === "smtp") return criarTransporteSmtp(ambiente);
  return {
    async preparar() {
      throw new Error("Configure o transporte de e-mail.");
    },
    async enviar() {
      throw new Error("Transporte de e-mail indisponível.");
    },
  };
}
