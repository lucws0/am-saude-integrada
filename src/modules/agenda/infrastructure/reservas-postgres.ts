import type { Prisma } from "../../../shared/database/generated/prisma/client";
import type { PedidoReserva } from "../domain/reservas";
import { ConflitoReserva, recursosOrdenados } from "../domain/reservas";
import { ErroAgenda } from "../domain/configuracao";
/** Percorre somente estruturas de erro conhecidas; nunca interpreta DETAIL com IDs/horários. */
export function sqlStateReserva(erro: unknown): string | undefined {
  const visitados = new Set<object>();
  function visitar(v: unknown, n: number): string | undefined {
    if (!v || typeof v !== "object" || n > 8 || visitados.has(v)) return;
    visitados.add(v);
    const r = v as Record<string, unknown>;
    for (const k of ["code", "sqlState", "originalCode"])
      if (
        typeof r[k] === "string" &&
        /^[0-9A-Z]{5}$/.test(r[k] as string) &&
        !String(r[k]).startsWith("P")
      )
        return r[k] as string;
    for (const k of ["cause", "meta", "driverAdapterError", "originalError"]) {
      const c = visitar(r[k], n + 1);
      if (c) return c;
    }
  }
  return visitar(erro, 0);
}
export function traduzirErroReserva(e: unknown): never {
  const codigo = sqlStateReserva(e);
  if (codigo === "23P01") throw new ConflitoReserva();
  if (codigo === "23505")
    throw new ErroAgenda(
      409,
      "REFERENCIA_JA_RESERVADA",
      "A origem já possui uma ocupação. Recarregue antes de repetir a operação.",
    );
  if (codigo === "40001" || codigo === "40P01")
    throw new ErroAgenda(
      409,
      "RESERVA_CONCORRENTE",
      "Outra operação alterou a agenda. Repita a operação completa.",
    );
  throw e;
}
export async function bloquearConfiguracaoReserva(tx: Prisma.TransactionClient, clinicaId: string) {
  await tx.$queryRaw`SELECT id FROM "Clinica" WHERE id=${clinicaId}::uuid FOR SHARE`;
}
export async function inserirConjuntoReservas(
  tx: Prisma.TransactionClient,
  clinicaId: string,
  atorId: string,
  p: PedidoReserva,
) {
  try {
    // As strings ISO são convertidas no PostgreSQL para preservar seus seis dígitos de precisão.
    const [o] = await tx.$queryRaw<{ id: string; versao: number }[]>`
      INSERT INTO "OcupacaoAgenda" ("clinicaId",tipo,"referenciaId","profissionalId","salaId","pacienteId",inicio,fim,"registradoPorId")
      VALUES (${clinicaId}::uuid,${p.tipo},${p.referenciaId}::uuid,${p.profissionalId ?? null}::uuid,${p.salaId ?? null}::uuid,${p.tipo === "sessao" ? p.pacienteId : null}::uuid,${p.inicio}::timestamptz,${p.fim}::timestamptz,${atorId}::uuid)
      RETURNING id,versao`;
    for (const r of recursosOrdenados(p))
      await tx.$executeRaw`
      INSERT INTO "ReservaAgenda" ("ocupacaoId","clinicaId","recursoTipo","recursoId",inicio,fim)
      VALUES (${o.id}::uuid,${clinicaId}::uuid,${r.tipo},${r.id}::uuid,${p.inicio}::timestamptz,${p.fim}::timestamptz)`;
    return o;
  } catch (e) {
    return traduzirErroReserva(e);
  }
}
