import { connect } from "node:net";
import { once } from "node:events";

export interface Antivirus {
  verificar(bytes: Buffer): Promise<"limpo" | "infectado">;
}
export class VarreduraIndisponivel extends Error {
  constructor() {
    super("Varredura indisponível. O arquivo permanece bloqueado.");
  }
}
/** INSTREAM em socket Unix local; sem arquivo temporário, shell ou rede externa. */
export function criarClamav(socket: string, timeoutMs = 30_000): Antivirus {
  if (
    !socket.startsWith("/") ||
    !Number.isInteger(timeoutMs) ||
    timeoutMs < 1 ||
    timeoutMs > 60_000
  )
    throw new VarreduraIndisponivel();
  return {
    async verificar(bytes) {
      const cliente = connect({ path: socket });
      let resposta = Buffer.alloc(0);
      let timer: ReturnType<typeof setTimeout> | undefined;
      const resultado = new Promise<"limpo" | "infectado">((resolve, reject) => {
        const falhar = () => reject(new VarreduraIndisponivel());
        timer = setTimeout(() => {
          falhar();
          cliente.destroy(new VarreduraIndisponivel());
        }, timeoutMs);
        cliente.on("error", falhar);
        cliente.on("end", () => {
          if (!resposta.includes(0)) falhar();
        });
        cliente.on("close", () => {
          if (!resposta.includes(0)) falhar();
        });
        cliente.on("data", (parte: Buffer) => {
          resposta = Buffer.concat([resposta, parte]);
          if (resposta.length > 4096) {
            falhar();
            cliente.destroy();
            return;
          }
          const fim = resposta.indexOf(0);
          if (fim < 0) return;
          const linha = resposta.subarray(0, fim).toString("utf8");
          if (linha === "stream: OK") resolve("limpo");
          else if (/^stream: .+ FOUND$/.test(linha)) resolve("infectado");
          else falhar();
        });
      });
      // Registrar consumo da rejeição antes de aguardar conexão/backpressure.
      void resultado.catch(() => {});
      const aguardar = (evento: "connect" | "drain") =>
        Promise.race([
          once(cliente, evento),
          resultado.then(() => {
            throw new VarreduraIndisponivel();
          }),
        ]);
      try {
        await aguardar("connect");
        cliente.write("zINSTREAM\0");
        for (let i = 0; i < bytes.length; i += 65536) {
          const parte = bytes.subarray(i, i + 65536),
            tamanho = Buffer.alloc(4);
          tamanho.writeUInt32BE(parte.length);
          if (!cliente.write(Buffer.concat([tamanho, parte]))) await aguardar("drain");
        }
        cliente.write(Buffer.alloc(4));
        return await resultado;
      } catch {
        throw new VarreduraIndisponivel();
      } finally {
        clearTimeout(timer);
        cliente.destroy();
      }
    },
  };
}
