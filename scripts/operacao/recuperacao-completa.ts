import { randomBytes, randomUUID } from "node:crypto";
import { resolve } from "node:path";
import { fileURLToPath } from "node:url";
import { criarChaveiro } from "../../src/shared/crypto/campos";
import {
  FIXTURE,
  sha256,
  recuperarCompleto,
  type Adapters,
  type Manifesto,
} from "../../src/shared/operacao/recuperacao-completa";

/** Não acessa env, disco, banco ou rede. Material descartável só em memória. */
export function criarEnsaioMemoria() {
  const chaveiro = criarChaveiro({
    ativa: "ensaio-v1",
    chaves: { "ensaio-v1": randomBytes(32).toString("base64") },
  });
  const contexto = {
    clinicaId: randomUUID(),
    registroId: randomUUID(),
    recurso: "fisioterapia" as const,
    campo: `arquivo:${randomUUID()}`,
  };
  const bytes = Buffer.from(JSON.stringify(chaveiro.cifrarArquivo(FIXTURE, contexto)));
  const banco = Buffer.from("fixture-banco-sintetico:v1");
  let bancoDestino: Buffer | undefined;
  const destino = new Map<string, Buffer>();
  const manifesto: Manifesto = {
    formato: 1,
    ambiente: "ensaio",
    dados: "sinteticos",
    conjuntoId: randomUUID(),
    banco: { versao: "sintetico-db-v1", sha256: sha256(banco) },
    objetos: [
      {
        id: "sintetico-objeto",
        versao: "sintetico-objeto-v1",
        sha256: sha256(bytes),
        bytes: bytes.length,
        chaveId: "ensaio-v1",
        chaveVersao: "sintetico-chave-v1",
        contexto,
      },
    ],
  };
  const adapters: Adapters = {
    banco: {
      async conferirCopia(ref) {
        if (ref.versao !== manifesto.banco.versao || ref.sha256 !== sha256(banco))
          throw new Error();
      },
      async restaurar() {
        bancoDestino = Buffer.from(banco);
      },
      async conferirDestino() {
        if (!bancoDestino?.equals(banco)) throw new Error();
      },
    },
    objetos: {
      async lerCopia(ref) {
        if (ref.id !== "sintetico-objeto" || ref.versao !== "sintetico-objeto-v1")
          throw new Error();
        return { versao: "sintetico-objeto-v1", bytes: Buffer.from(bytes) };
      },
      async restaurar(ref, valor) {
        destino.set(ref.id, Buffer.from(valor));
      },
      async lerDestino(ref) {
        const b = destino.get(ref.id);
        if (!b) throw new Error();
        return { versao: "sintetico-objeto-v1", bytes: b };
      },
    },
    chaveiro: {
      async recuperar(ref) {
        if (ref.id !== "ensaio-v1" || ref.versao !== "sintetico-chave-v1") throw new Error();
        return { ...ref, chaveiro };
      },
    },
    // O ensaio sintético não tem exclusões anteriores ao snapshot; a etapa existe
    // e deve ser vencida para que a conferência final autorize o sucesso.
    reaplicacao: {
      async reaplicar() {},
    },
    // Somente fixture em memória: não contém cadastro administrativo a anonimizar.
    // Adapters de banco real devem executar sua própria reaplicação obrigatória.
    anonimizacao: {
      async reaplicar() {},
    },
  };
  return { manifesto, adapters };
}

/** Slot futuro DB: chamar somente após main reservar/provisionar o ensaio. */
export function criarAdapterBancoExistente(opcoes: {
  destinoConfig: string;
  copia: string;
  conferirCopia: Adapters["banco"]["conferirCopia"];
}): Adapters["banco"] {
  return {
    conferirCopia: opcoes.conferirCopia,
    async restaurar(ref) {
      await opcoes.conferirCopia(ref);
      const { restore } = await import("./restore");
      await restore(opcoes.destinoConfig, opcoes.copia);
    },
    async conferirDestino() {
      const { conferirFixture } = await import("./ensaio");
      const { lerConfiguracao } = await import("./seguranca");
      await conferirFixture(await lerConfiguracao(opcoes.destinoConfig));
    },
  };
}
if (process.argv[1] && resolve(process.argv[1]) === fileURLToPath(import.meta.url)) {
  if (process.argv.length !== 3 || process.argv[2] !== "--memoria-sintetica") {
    console.error("Use somente --memoria-sintetica.");
    process.exitCode = 1;
  } else {
    const { manifesto, adapters } = criarEnsaioMemoria();
    const relatorio = await recuperarCompleto(manifesto, adapters);
    console.info(JSON.stringify(relatorio));
    if (!relatorio.sucesso) process.exitCode = 1;
  }
}
