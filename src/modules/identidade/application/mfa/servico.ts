import { createHash, randomBytes, timingSafeEqual } from "node:crypto";
import { base32, conferirTotp, novoSegredo } from "../../domain/mfa/totp";
import type { CofreMfa, EscopoMfa } from "./cofre";

export type EstadoMfa = {
  segredoCifrado: string;
  ativo: boolean;
  cadastroExpiraEm: number;
  ultimoContador: number;
  recuperacaoHashes: string[];
};
export type AtorMfa = EscopoMfa & { comprovante: string };
export interface TransacaoMfa {
  /** Revalidar usuário/clínica ativos, versão de credenciais, escopo e prova emitida pelo servidor.
   * cadastro exige reautenticação recente; desafio exige prova de senha, curta e não consumida. */
  autorizar(ator: AtorMfa, finalidade: "cadastro" | "desafio"): Promise<boolean>;
  /** Incremento persistente, inclusive para códigos inválidos, sem reset por recadastro. */
  consumirTentativa(agora: number, maximo: number, janelaMs: number): Promise<boolean>;
  ler(): Promise<EstadoMfa | null>;
  salvar(estado: EstadoMfa): Promise<void>;
  /** Consumo da prova de senha no mesmo commit do fator; impede reuso entre instâncias. */
  consumirComprovante(comprovante: string): Promise<void>;
}
export interface RepositorioMfa {
  /** Lock exclusivo por (clínica, usuário), inclusive sem registro. Commit antes de retornar;
   * rollback integral em exceção; incluir limites, prova e estado na mesma transação. */
  transacionar<T>(escopo: EscopoMfa, executar: (tx: TransacaoMfa) => Promise<T>): Promise<T>;
}
const hashRecuperacao = (e: EscopoMfa, codigo: string) =>
  createHash("sha256")
    .update(JSON.stringify(["am-mfa-recovery", 1, e.clinicaId, e.usuarioId, codigo]))
    .digest("hex");
export function criarServicoMfa(repo: RepositorioMfa, cofre: CofreMfa, agora = Date.now) {
  async function operar<T>(
    ator: AtorMfa,
    finalidade: "cadastro" | "desafio",
    fn: (tx: TransacaoMfa, instante: number) => Promise<T>,
  ): Promise<T | null> {
    if (!ator.clinicaId || !ator.usuarioId || !ator.comprovante) return null;
    return repo.transacionar(ator, async (tx) => {
      if (!(await tx.autorizar(ator, finalidade))) return null;
      const instante = agora();
      if (!Number.isSafeInteger(instante) || instante < 0) throw new Error("Relógio MFA inválido");
      if (!(await tx.consumirTentativa(instante, 5, 15 * 60_000))) return null;
      return fn(tx, instante);
    });
  }
  return {
    iniciarCadastro(ator: AtorMfa) {
      return operar(ator, "cadastro", async (tx, instante) => {
        const atual = await tx.ler();
        if (atual?.ativo) return null; // substituição/desativação exige fluxo separado.
        const segredo = novoSegredo();
        await tx.salvar({
          segredoCifrado: await cofre.cifrar(segredo, ator),
          ativo: false,
          cadastroExpiraEm: instante + 10 * 60_000,
          ultimoContador: -1,
          recuperacaoHashes: [],
        });
        return {
          segredoBase32: base32(segredo),
          algoritmo: "SHA1",
          digitos: 6,
          periodo: 30,
        } as const;
      });
    },
    confirmarCadastro(ator: AtorMfa, codigo: string) {
      return operar(ator, "cadastro", async (tx, instante) => {
        const estado = await tx.ler();
        if (!estado || estado.ativo || instante >= estado.cadastroExpiraEm) return null;
        const contador = conferirTotp(
          await cofre.abrir(estado.segredoCifrado, ator),
          codigo,
          instante,
          estado.ultimoContador,
        );
        if (contador === null) return null;
        const codigos = Array.from({ length: 10 }, () => randomBytes(16).toString("hex"));
        await tx.salvar({
          ...estado,
          ativo: true,
          ultimoContador: contador,
          recuperacaoHashes: codigos.map((c) => hashRecuperacao(ator, c)),
        });
        await tx.consumirComprovante(ator.comprovante);
        return { codigosRecuperacao: codigos };
      });
    },
    verificar(ator: AtorMfa, codigo: string, tipo: "totp" | "recuperacao" = "totp") {
      return operar(ator, "desafio", async (tx, instante) => {
        const estado = await tx.ler();
        if (!estado?.ativo) return null;
        let proximo = { ...estado };
        if (tipo === "totp") {
          const contador = conferirTotp(
            await cofre.abrir(estado.segredoCifrado, ator),
            codigo,
            instante,
            estado.ultimoContador,
          );
          if (contador === null) return null;
          proximo.ultimoContador = contador;
        } else if (tipo === "recuperacao") {
          if (typeof codigo !== "string" || !/^[a-f0-9]{32}$/.test(codigo)) return null;
          const hash = hashRecuperacao(ator, codigo);
          const indice = estado.recuperacaoHashes.findIndex(
            (h) => h.length === 64 && timingSafeEqual(Buffer.from(h), Buffer.from(hash)),
          );
          if (indice < 0) return null;
          proximo = {
            ...estado,
            recuperacaoHashes: estado.recuperacaoHashes.filter((_, i) => i !== indice),
          };
        } else return null;
        await tx.salvar(proximo);
        await tx.consumirComprovante(ator.comprovante);
        return { verificado: true } as const;
      });
    },
  };
}
