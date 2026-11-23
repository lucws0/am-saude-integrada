import type { AtorMfa, EstadoMfa, RepositorioMfa } from "./servico";

export interface ConexaoSqlMfa {
  query<T extends Record<string, unknown>>(
    sql: string,
    parametros: unknown[],
  ): Promise<{ rows: T[] }>;
}
export interface BancoSqlMfa {
  /** Usar conexão dedicada com BEGIN/COMMIT/ROLLBACK; não devolver resultado antes do COMMIT. */
  transacao<T>(executar: (sql: ConexaoSqlMfa) => Promise<T>): Promise<T>;
}
export interface ProvasMfa {
  /** Executar na conexão recebida; validar ator a partir de prova opaca persistida e confiável,
   * nunca aceitar identidade/tenant declarados pelo cliente como autorização. */
  autorizar(
    sql: ConexaoSqlMfa,
    ator: AtorMfa,
    finalidade: "cadastro" | "desafio",
  ): Promise<boolean>;
  /** UPDATE condicional com RETURNING; lançar se prova expirada/consumida/revogada.
   * Mesma conexão/transação, inclusive emissão do resultado autenticado se houver. */
  consumir(sql: ConexaoSqlMfa, ator: AtorMfa): Promise<void>;
}
/** SQL parametrizado PostgreSQL; não abre conexão nem carrega configuração. */
export function criarRepositorioSqlMfa(banco: BancoSqlMfa, provas: ProvasMfa): RepositorioMfa {
  return {
    transacionar(escopo, executar) {
      return banco.transacao(async (sql) => {
        // Ordem global: Usuario antes do advisory MFA (inclusive no hook de login).
        await sql.query(
          'SELECT id FROM "Usuario" WHERE "clinicaId" = $1::uuid AND id = $2::uuid FOR UPDATE',
          [escopo.clinicaId, escopo.usuarioId],
        );
        // Lock cobre também o primeiro cadastro. Colisões só serializam usuários distintos.
        await sql.query("SELECT pg_advisory_xact_lock(hashtextextended($1, 0))::text", [
          JSON.stringify(["am-mfa", escopo.clinicaId, escopo.usuarioId]),
        ]);
        let autorizado: AtorMfa | null = null;
        const parametros = [escopo.clinicaId, escopo.usuarioId];
        return executar({
          async autorizar(ator, finalidade) {
            if (ator.clinicaId !== escopo.clinicaId || ator.usuarioId !== escopo.usuarioId)
              return false;
            const ok = await provas.autorizar(sql, ator, finalidade);
            autorizado = ok ? ator : null;
            return ok;
          },
          async consumirTentativa(agora, maximo, janelaMs) {
            if (!autorizado) throw new Error("Operação MFA não autorizada");
            const { rows } = await sql.query<{ tentativas: number }>(
              `
              INSERT INTO "MfaNativo" ("clinicaId", "usuarioId", "inicioJanela", tentativas)
              VALUES ($1, $2, $3, 1)
              ON CONFLICT ("clinicaId", "usuarioId") DO UPDATE SET
                "inicioJanela" = CASE WHEN "MfaNativo"."inicioJanela" <= $4 THEN $3 ELSE "MfaNativo"."inicioJanela" END,
                tentativas = CASE WHEN "MfaNativo"."inicioJanela" <= $4 THEN 1 ELSE LEAST("MfaNativo".tentativas + 1, 1000000) END
              RETURNING tentativas`,
              [...parametros, agora, agora - janelaMs],
            );
            return rows.length === 1 && rows[0].tentativas <= maximo;
          },
          async ler() {
            if (!autorizado) throw new Error("Operação MFA não autorizada");
            const { rows } = await sql.query<{ estado: EstadoMfa | null }>(
              'SELECT estado FROM "MfaNativo" WHERE "clinicaId" = $1 AND "usuarioId" = $2 FOR UPDATE',
              parametros,
            );
            return rows[0]?.estado ?? null;
          },
          async salvar(estado) {
            if (!autorizado) throw new Error("Operação MFA não autorizada");
            const { rows } = await sql.query<{ usuarioId: string }>(
              'UPDATE "MfaNativo" SET estado = $3::jsonb WHERE "clinicaId" = $1 AND "usuarioId" = $2 RETURNING "usuarioId"',
              [...parametros, JSON.stringify(estado)],
            );
            if (rows.length !== 1) throw new Error("Persistência MFA indisponível");
          },
          async consumirComprovante(comprovante) {
            if (!autorizado || autorizado.comprovante !== comprovante)
              throw new Error("Operação MFA não autorizada");
            await provas.consumir(sql, autorizado);
          },
        });
      });
    },
  };
}
