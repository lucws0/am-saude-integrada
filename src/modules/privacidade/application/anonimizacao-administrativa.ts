import { createHash, randomUUID } from "node:crypto";
import type { Prisma } from "../../../shared/database/generated/prisma/client";
import { NOME_ANONIMIZADO } from "../../pacientes/domain/paciente";
import { ConflitoPrivacidade } from "../domain/solicitacoes";

/**
 * Anonimização administrativa irreversível: substitui identificadores estruturados
 * por marcadores fixos ou NULL. Não usa HMAC/chave — não há mapa de volta.
 *
 * `Paciente.situacao` tem CHECK ('ativo','arquivado') e a regra `Paciente_arquivamento`
 * exige arquivadoEm/arquivadoPorId. Portanto o marcador durável é o nome normalizado
 * substituído (`nomeBusca='ANONIMIZADO'`), não um novo valor de situação.
 *
 * Não toca registros clínicos finalizados, consentimentos, eventos imutáveis,
 * obrigações financeiras, objetos S3 nem triggers.
 */
type Tx = Prisma.TransactionClient;
type Ator = { id: string; clinicaId: string };

/** O CHECK de `Paciente.situacao` não permite um valor novo; anonimizado fica arquivado. */
export const SITUACAO_POS_ANONIMIZACAO = "arquivado";
export const IDENTIDADE_ANONIMIZADA = "anonimizado";
export const MARCADOR_NOME = NOME_ANONIMIZADO;
const NASCIMENTO_ANONIMO = new Date(Date.UTC(1900, 0, 1));

export interface ResultadoAnonimizacao {
  operacao: string;
  categoria: string;
  [chave: string]: unknown;
}

async function atualizarCadastro(
  tx: Tx,
  clinicaId: string,
  pacienteId: string,
  atorId?: string,
  reaplicar = false,
) {
  const [atual] = await tx.$queryRaw<{ situacao: string; nomeBusca: string }[]>`
    SELECT situacao,"nomeBusca" FROM "Paciente"
    WHERE id=${pacienteId}::uuid AND "clinicaId"=${clinicaId}::uuid`;
  if (!atual) throw new ConflitoPrivacidade("PACIENTE_INELIGIVEL");
  if (!reaplicar && atual.nomeBusca === MARCADOR_NOME) return { jaAnonimizado: true };

  const n = await tx.$executeRaw`
    UPDATE "Paciente" SET
      nome=${MARCADOR_NOME}, "nomeBusca"=${MARCADOR_NOME},
      "nomeSocial"=NULL, "nomeSocialBusca"=NULL,
      nascimento=${NASCIMENTO_ANONIMO}::date,
      documento=NULL, telefone=NULL, email=NULL,
      logradouro=NULL, numero=NULL, complemento=NULL,
      bairro=NULL, cidade=NULL, uf=NULL, cep=NULL,
      situacao=${SITUACAO_POS_ANONIMIZACAO},
      "arquivadoEm"=COALESCE("arquivadoEm", clock_timestamp()),
      "arquivadoPorId"=COALESCE(${atorId ?? null}::uuid, "arquivadoPorId"),
      versao=versao+1, "atualizadoEm"=clock_timestamp()
    WHERE id=${pacienteId}::uuid AND "clinicaId"=${clinicaId}::uuid
      AND (${reaplicar}::boolean OR "nomeBusca"<>${MARCADOR_NOME})`;
  if (n !== 1) throw new ConflitoPrivacidade("PACIENTE_INELIGIVEL");
  return { jaAnonimizado: false };
}

async function atualizarContatos(tx: Tx, pacienteId: string) {
  // CHECK(telefone IS NOT NULL OR email IS NOT NULL) e CHECK(NOT emergencia OR telefone IS NOT NULL):
  // o telefone recebe o mesmo marcador fixo, sem valor original nem chave de reversão.
  return tx.$executeRaw`
    UPDATE "ContatoPaciente" SET
      nome=${MARCADOR_NOME}, parentesco=${IDENTIDADE_ANONIMIZADA},
      telefone=${IDENTIDADE_ANONIMIZADA}, email=NULL, "atualizadoEm"=clock_timestamp()
    WHERE "pacienteId"=${pacienteId}::uuid
      AND (nome<>${MARCADOR_NOME} OR parentesco<>${IDENTIDADE_ANONIMIZADA}
        OR telefone<>${IDENTIDADE_ANONIMIZADA} OR email IS NOT NULL)`;
}

async function atualizarRepresentacao(tx: Tx, pacienteId: string) {
  // Trigger `preservar_representacao` só permite mudar `ativo`/`revogadaEm`.
  const responsaveis = await tx.$executeRaw`
    UPDATE "ResponsavelPaciente" SET ativo=false
    WHERE "pacienteId"=${pacienteId}::uuid AND ativo=true`;
  const excecoes = await tx.$executeRaw`
    UPDATE "ExcecaoRepresentacao" SET "revogadaEm"=clock_timestamp()
    WHERE "pacienteId"=${pacienteId}::uuid AND "revogadaEm" IS NULL`;
  return { responsaveis, excecoes };
}

async function atualizarFinanceiro(tx: Tx, pacienteId: string) {
  return tx.$executeRaw`
    UPDATE "PlanoPaciente" SET matricula=${IDENTIDADE_ANONIMIZADA}, "atualizadoEm"=clock_timestamp()
    WHERE "pacienteId"=${pacienteId}::uuid AND matricula<>${IDENTIDADE_ANONIMIZADA}`;
}

/** Chamado pelo executor dentro da transação auditada da solicitação. */
export async function anonimizarCategoria(
  tx: Tx,
  clinicaId: string,
  pacienteId: string,
  categoria: string,
  atorId: string,
): Promise<ResultadoAnonimizacao | undefined> {
  switch (categoria) {
    case "cadastro": {
      const r = await atualizarCadastro(tx, clinicaId, pacienteId, atorId);
      return { operacao: "cadastro_anonimizado", categoria, ...r };
    }
    case "contatos":
      return {
        operacao: "contatos_anonimizados",
        categoria,
        anonimizados: await atualizarContatos(tx, pacienteId),
      };
    case "representacao": {
      const r = await atualizarRepresentacao(tx, pacienteId);
      return {
        operacao: "representacao_anonimizada",
        categoria,
        ...r,
        // Nomes/justificativas são imutáveis por trigger; só há desativação.
        camposImutaveisPreservados: ["nome", "verificacaoReferencia", "justificativa"],
      };
    }
    case "financeiro": {
      const matriculas = await atualizarFinanceiro(tx, pacienteId);
      return {
        operacao: "financeiro_anonimizado",
        categoria,
        matriculas,
        obrigacoesPreservadas: true,
      };
    }
    case "clinico":
    case "nota_privada":
    case "backups":
      return {
        operacao: "preservacao",
        categoria,
        motivo: "conteudo_clinico_imutavel_sem_anonimizacao",
      };
    default:
      return undefined;
  }
}

type SolicitacaoIdentidade = {
  id: string;
  versao: number;
  identidadeReferencia: string | null;
};

/**
 * Limpa a referência de identidade da solicitação pela via auditada. O marcador
 * não permite reverter nem correlacionar com o dado original. A trigger
 * `conferir_estado_titular_auditado` só aceita troca de identidade quando a ação
 * do comando é `verificar`; por isso o comando reusa essa ação.
 */
export async function anonimizarIdentidade(
  tx: Tx,
  solicitacaoId: string,
  ator: Ator,
) {
  const [s] = await tx.$queryRaw<SolicitacaoIdentidade[]>`
    SELECT id,versao,"identidadeReferencia" FROM "SolicitacaoTitular" WHERE id=${solicitacaoId}::uuid`;
  if (!s || !s.identidadeReferencia || s.identidadeReferencia === IDENTIDADE_ANONIMIZADA)
    return { jaAnonimizado: true };

  const cmd = randomUUID(),
    versao = s.versao + 1,
    resultado = {
      id: s.id,
      versao,
      operacao: "identidade_anonimizada",
      executado: true,
    };
  const hash = createHash("sha256").update(JSON.stringify(resultado)).digest("hex");
  await tx.$executeRaw`
    INSERT INTO "ComandoTitular"(id,"clinicaId","solicitacaoId","atorId","chavePedido","pedidoHash",acao,resultado)
    VALUES(${cmd}::uuid,${ator.clinicaId}::uuid,${s.id}::uuid,${ator.id}::uuid,${randomUUID()}::uuid,${hash},'verificar',${JSON.stringify(resultado)}::jsonb)`;
  await tx.$executeRaw`
    INSERT INTO "EventoSolicitacaoTitular"("clinicaId","solicitacaoId","comandoId","atorId",acao,versao)
    VALUES(${ator.clinicaId}::uuid,${s.id}::uuid,${cmd}::uuid,${ator.id}::uuid,'verificar',${versao})`;
  const n = await tx.$executeRaw`
    UPDATE "SolicitacaoTitular" SET versao=${versao},
      "identidadeReferencia"=${IDENTIDADE_ANONIMIZADA},
      "ultimoComandoId"=${cmd}::uuid, "atualizadoEm"=clock_timestamp()
    WHERE id=${s.id}::uuid AND versao=${s.versao}`;
  if (n !== 1) throw new ConflitoPrivacidade("VERSAO_SOLICITACAO");
  return { jaAnonimizado: false, versao };
}

/** Reaplicação pós-restore: varre o marcador persistido, sem trilha com IDs. */
export async function reaplicarAnonimizacao(tx: Tx) {
  const pacientes = await tx.$queryRaw<{ id: string; clinicaId: string }[]>`
    SELECT id,"clinicaId" FROM "Paciente" WHERE "nomeBusca"=${MARCADOR_NOME}`;
  let contatos = 0,
    responsaveis = 0,
    excecoes = 0,
    matriculas = 0;
  for (const p of pacientes) {
    await atualizarCadastro(tx, p.clinicaId, p.id, undefined, true);
    contatos += await atualizarContatos(tx, p.id);
    const rep = await atualizarRepresentacao(tx, p.id);
    responsaveis += rep.responsaveis;
    excecoes += rep.excecoes;
    matriculas += await atualizarFinanceiro(tx, p.id);
  }
  const [identidades] = await tx.$queryRaw<{ total: bigint }[]>`
    SELECT count(*)::bigint AS total FROM "SolicitacaoTitular"
    WHERE tipo='anonimizacao' AND "identidadeReferencia"=${IDENTIDADE_ANONIMIZADA}`;
  return {
    operacao: "anonimizacao_reaplicada",
    pacientes: pacientes.length,
    contatos,
    responsaveis,
    excecoes,
    matriculas,
    identidades: Number(identidades?.total ?? 0),
  };
}
