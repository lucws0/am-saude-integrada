import { mkdir, writeFile, realpath, chmod } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";

export type MensagemAcesso = {
  destinatario: string;
  link: string;
  finalidade: "convite" | "recuperacao";
  expiraEm: Date;
};
export interface TransporteAcesso {
  preparar(): Promise<void>;
  enviar(mensagem: MensagemAcesso): Promise<void>;
}
/** Apenas arquivo privado de desenvolvimento; nunca publicar esta pasta via HTTP. */
export function criarTransporteLocal(
  ambiente: NodeJS.ProcessEnv = process.env,
  raiz = process.cwd(),
): TransporteAcesso {
  const caixa = ambiente.EMAIL_LOCAL_CAIXA ?? "desenvolvimento";
  if (!/^[A-Za-z0-9_-]{1,64}$/.test(caixa)) throw new Error("Caixa local inválida.");
  const pasta = path.join(raiz, ".local", "emails", caixa);
  async function preparar() {
    if (ambiente.NODE_ENV !== "development" || ambiente.EMAIL_TRANSPORTE !== "local")
      throw new Error("Transporte local de e-mail indisponível.");
    await mkdir(pasta, { recursive: true, mode: 0o700 });
    const destino = await realpath(pasta);
    if (destino !== path.resolve(pasta))
      throw new Error("Diretório de e-mail não pode apontar para outro destino.");
    await chmod(pasta, 0o700);
  }
  return {
    preparar,
    async enviar(mensagem) {
      await preparar();
      if (/[\r\n]/.test(mensagem.destinatario)) throw new Error("Destinatário inválido.");
      const assunto =
        mensagem.finalidade === "convite" ? "Convite para a equipe" : "Recuperação de acesso";
      const corpo = `To: ${mensagem.destinatario}\r\nSubject: ${assunto} — AM Saúde Integrada\r\nContent-Type: text/plain; charset=utf-8\r\n\r\n${assunto}\r\n\r\nAbra o endereço para definir sua senha:\r\n${mensagem.link}\r\n\r\nVálido até ${mensagem.expiraEm.toISOString()}. O link só pode ser usado uma vez. Se não reconhece esta solicitação, ignore a mensagem.\r\n`;
      await writeFile(path.join(pasta, `${randomUUID()}.eml`), corpo, {
        encoding: "utf8",
        mode: 0o600,
        flag: "wx",
      });
    },
  };
}
