import { Prisma } from "../../../../shared/database/generated/prisma/client";
import { autorizar, type Solicitante } from "../../../../shared/auth/policies/servidor";
import { predicadoSql } from "../../../../shared/auth/policies/sql";
import { AcessoNegado } from "../../../../shared/auth/policies/erros";
type Fonte = {
  clinica: string;
  paciente: string;
  emitente: string;
  conselho: "CRP" | "CREFITO";
  registroConselho: string;
  fuso: string;
};
export async function carregarFonteDocumento(
  tx: Prisma.TransactionClient,
  ator: Solicitante,
  recurso: "registroPsicologico" | "fisioterapia",
  registroId: string,
  permitirArquivado = false,
) {
  const d = { recurso, registroId };
  const categoria = recurso === "registroPsicologico" ? "psicologia" : "fisioterapia";
  const tabela =
    recurso === "registroPsicologico"
      ? Prisma.raw('"RegistroPsicologico"')
      : Prisma.raw('"RegistroFisioterapia"');
  const escopo = await autorizar(tx, ator, d.recurso, "exportar");
  const linhas = await tx.$queryRaw<Fonte[]>(Prisma.sql`
        SELECT c.nome AS clinica, p.nome AS paciente, prof.nome AS emitente,
          h.conselho::text AS conselho,
          h.regiao::text || '/' || h."numeroRegistro" AS "registroConselho",
          c."fusoHorario" AS fuso
        FROM ${tabela} r
        JOIN "Clinica" c ON c.id=r."clinicaId"
        JOIN "Paciente" p ON p.id=r."pacienteId" AND p."clinicaId"=c.id
        JOIN "Profissional" prof ON prof.id=r."autorProfissionalId" AND prof."clinicaId"=c.id
        JOIN "HabilitacaoProfissional" h ON h."profissionalId"=prof.id
          AND h.ativo AND h.especialidade::text=${categoria}
          AND h.conselho::text=${categoria === "psicologia" ? "CRP" : "CREFITO"}
        WHERE r.id=${d.registroId}::uuid AND r."autorUsuarioId"=${ator.id}::uuid
          AND r.estado='finalizado' AND r."adendoDeId" IS NULL
          AND ${permitirArquivado ? Prisma.sql`p.situacao IN ('ativo','arquivado')` : Prisma.sql`p.situacao='ativo'`}
          AND ${predicadoSql(escopo, d.recurso, "exportar")}
      `);
  if (!linhas[0]) throw new AcessoNegado();
  return { dados: linhas[0], escopo };
}
