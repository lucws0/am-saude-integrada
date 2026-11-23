import { parseArgs } from "node:util";
import { emitKeypressEvents } from "node:readline";
import { z } from "zod";
import { criarBanco } from "../src/shared/database/conexao";
import { provisionarPrimeiroAdmin } from "../src/modules/identidade/application/provisionamento";
import { ConflitoUsuario } from "../src/modules/identidade/domain/usuarios";

async function lerSenha(mensagem: string): Promise<string> {
  if (!process.stdin.isTTY || !process.stdin.setRawMode)
    throw new Error("Use terminal interativo ou --senha-stdin com entrada privada.");
  process.stdout.write(mensagem);
  emitKeypressEvents(process.stdin);
  process.stdin.setRawMode(true);
  process.stdin.resume();
  return new Promise((resolve, reject) => {
    let valor = "";
    function limpar() {
      process.stdin.removeListener("keypress", tecla);
      process.stdin.setRawMode(false);
      process.stdin.pause();
      process.stdout.write("\n");
    }
    function tecla(texto: string, key: { name?: string; ctrl?: boolean }) {
      if (key.ctrl && key.name === "c") {
        limpar();
        reject(new Error("Operação cancelada."));
        return;
      }
      if (key.name === "return" || key.name === "enter") {
        limpar();
        resolve(valor);
        return;
      }
      if (key.name === "backspace") {
        valor = Array.from(valor).slice(0, -1).join("");
        return;
      }
      if (
        texto &&
        !key.ctrl &&
        !/[\r\n\x00-\x1f]/.test(texto) &&
        Buffer.byteLength(valor + texto) <= 512
      )
        valor += texto;
    }
    process.stdin.on("keypress", tecla);
  });
}
async function senhasEntrada() {
  if (process.stdin.isTTY) throw new Error("--senha-stdin exige entrada redirecionada privada.");
  const partes: Buffer[] = [];
  let tamanho = 0;
  for await (const parte of process.stdin) {
    const b = Buffer.from(parte);
    tamanho += b.byteLength;
    if (tamanho > 2048) throw new Error("Entrada excede o limite.");
    partes.push(b);
  }
  const linhas = Buffer.concat(partes)
    .toString("utf8")
    .replace(/\r?\n$/, "")
    .split(/\r?\n/);
  if (linhas.length !== 2) throw new Error("Forneça senha e confirmação em duas linhas.");
  return linhas;
}
let banco: ReturnType<typeof criarBanco> | undefined;
try {
  const { values } = parseArgs({
    options: {
      nome: { type: "string" },
      email: { type: "string" },
      clinica: { type: "string" },
      "confirmar-primeiro-admin": { type: "boolean" },
      "senha-stdin": { type: "boolean" },
      help: { type: "boolean" },
    },
    strict: true,
  });
  if (values.help) {
    console.info(
      "Uso: provisionar:admin -- --confirmar-primeiro-admin --nome 'Nome' --email 'email' --clinica 'Clínica'. Senha é solicitada sem eco; --senha-stdin lê duas linhas de entrada privada.",
    );
  } else {
    if (!values["confirmar-primeiro-admin"] || !values.nome || !values.email || !values.clinica)
      throw new Error("Informe confirmação explícita, nome, e-mail e clínica. Consulte --help.");
    const [senha, confirmacao] = values["senha-stdin"]
      ? await senhasEntrada()
      : [
          await lerSenha("Senha (8–128 caracteres, com maiúscula e símbolo, sem eco): "),
          await lerSenha("Confirme a senha: "),
        ];
    if (senha !== confirmacao) throw new Error("As senhas devem ser iguais.");
    banco = criarBanco(process.env.DATABASE_URL ?? "");
    const resultado = await provisionarPrimeiroAdmin(
      banco,
      { nome: values.nome, email: values.email, nomeClinica: values.clinica, senha },
      true,
    );
    console.info(`Primeiro administrador provisionado explicitamente. ID: ${resultado.id}`);
  }
} catch (erro) {
  // Não imprimir argumentos, senha, stack ou mensagem do driver.
  if (erro instanceof z.ZodError)
    console.error("Dados inválidos. Confira nome, e-mail e política de senha.");
  else if (erro instanceof ConflitoUsuario) console.error(erro.message);
  else
    console.error(
      "Provisionamento não realizado. Confira os argumentos, a confirmação, as senhas, a conexão e as migrations.",
    );
  process.exitCode = 1;
} finally {
  await banco?.$disconnect();
}
