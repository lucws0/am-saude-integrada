import nodemailer, { type SendMailOptions } from "nodemailer";
import type SMTPTransport from "nodemailer/lib/smtp-transport";
import { z } from "zod";
import type { TransporteAcesso } from "./local";

type ClienteSmtp = {
  sendMail(mensagem: SendMailOptions): Promise<{ accepted?: unknown[]; rejected?: unknown[] }>;
  close(): void;
};
type CriarCliente = (opcoes: SMTPTransport.Options) => ClienteSmtp;
const configuracaoSchema = z.object({
  host: z
    .string()
    .min(1)
    .max(253)
    .regex(/^[A-Za-z0-9.-]+$/),
  porta: z.enum(["465", "587"]),
  usuario: z.string().min(1).max(320),
  senha: z.string().min(1).max(4096),
  remetente: z.email(),
});
export function criarTransporteSmtp(
  ambiente: NodeJS.ProcessEnv = process.env,
  criarCliente: CriarCliente = (opcoes) => nodemailer.createTransport(opcoes),
): TransporteAcesso {
  function configuracao() {
    if (ambiente.EMAIL_TRANSPORTE !== "smtp") throw new Error("Transporte SMTP não selecionado.");
    const resultado = configuracaoSchema.safeParse({
      host: ambiente.SMTP_HOST,
      porta: ambiente.SMTP_PORT ?? "465",
      usuario: ambiente.SMTP_USER,
      senha: ambiente.SMTP_PASSWORD,
      remetente: ambiente.EMAIL_REMETENTE,
    });
    if (!resultado.success) throw new Error("Configuração SMTP indisponível.");
    return resultado.data;
  }
  return {
    async preparar() {
      configuracao();
    },
    async enviar(mensagem) {
      const config = configuracao();
      const cliente = criarCliente({
        host: config.host,
        port: Number(config.porta),
        secure: config.porta === "465",
        requireTLS: config.porta === "587",
        ignoreTLS: false,
        auth: { user: config.usuario, pass: config.senha },
        tls: { rejectUnauthorized: true, minVersion: "TLSv1.2", servername: config.host },
        connectionTimeout: 10_000,
        greetingTimeout: 10_000,
        socketTimeout: 15_000,
        logger: false,
        debug: false,
        disableFileAccess: true,
        disableUrlAccess: true,
      });
      try {
        const assunto =
          mensagem.finalidade === "convite" ? "Convite para a equipe" : "Recuperação de acesso";
        const resultado = await cliente.sendMail({
          from: config.remetente,
          to: mensagem.destinatario,
          subject: `${assunto} — AM Saúde Integrada`,
          text: `${assunto}\n\nAbra o endereço para definir sua senha:\n${mensagem.link}\n\nO link vale até ${mensagem.expiraEm.toISOString()} e só pode ser usado uma vez. Se não reconhece a solicitação, ignore esta mensagem.`,
        });
        if (!resultado.accepted?.length || resultado.rejected?.length)
          throw new Error("Destinatário não aceito.");
      } catch {
        throw new Error("Entrega de acesso indisponível.");
      } finally {
        cliente.close();
      }
    },
  };
}
