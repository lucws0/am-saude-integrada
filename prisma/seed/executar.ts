import type { PrismaClient } from "../../src/shared/database/generated/prisma/client";
import { gerarHashSenha, senhaValida } from "../../src/shared/auth/senhas";
import { serializarAdministracao } from "../../src/modules/identidade/application/usuarios";
import {
  CLINICA_FICTICIA_ID,
  MARCADOR_SEED,
  CONTAS_FICTICIAS,
  PROFISSIONAIS_FICTICIOS,
  SALAS_FICTICIAS,
} from "./dados";

export class SeedRecusado extends Error {
  constructor() {
    super(
      "Seed fictício recusado. Confira ambiente, confirmação, banco dedicado, senha e conflitos de identidade.",
    );
  }
}
export function validarAmbienteSeed(ambiente: Readonly<Record<string, string | undefined>>) {
  try {
    if (
      !["development", "test"].includes(ambiente.NODE_ENV ?? "") ||
      ambiente.SEED_FICTICIO_CONFIRMAR !== "SIM" ||
      !senhaValida(ambiente.SEED_FICTICIO_SENHA)
    )
      throw new Error();
    const url = new URL(ambiente.DATABASE_URL ?? "");
    const nome = url.pathname.slice(1);
    if (
      !["postgres:", "postgresql:"].includes(url.protocol) ||
      !["127.0.0.1", "localhost", "[::1]"].includes(url.hostname) ||
      !url.username ||
      !url.password ||
      !url.port ||
      url.search ||
      url.hash ||
      !/^[a-zA-Z][a-zA-Z0-9_]{0,62}$/.test(nome) ||
      ["postgres", "template0", "template1"].includes(nome) ||
      ambiente.SEED_FICTICIO_BANCO !== nome
    )
      throw new Error();
    return { nome, senha: ambiente.SEED_FICTICIO_SENHA! };
  } catch {
    throw new SeedRecusado();
  }
}

/** Somente operação de terminal; não importar em handlers nem executar em startup. */
export async function executarSeedFicticio(
  banco: PrismaClient,
  ambiente: Readonly<Record<string, string | undefined>>,
) {
  const config = validarAmbienteSeed(ambiente);
  return banco.$transaction(
    async (tx) => {
      await serializarAdministracao(tx);
      const [atual] = await tx.$queryRaw<{ nome: string }[]>`SELECT current_database() AS nome`;
      if (atual.nome !== config.nome) throw new SeedRecusado();
      const marcador = await tx.marcadorSeedFicticio.findUnique({ where: { id: MARCADOR_SEED } });
      if (!marcador) {
        if ((await tx.clinica.count()) || (await tx.marcadorSeedFicticio.count()))
          throw new SeedRecusado();
        await tx.clinica.create({
          data: { id: CLINICA_FICTICIA_ID, nome: "Clínica Fictícia — AM Saúde Integrada" },
        });
        await tx.marcadorSeedFicticio.create({
          data: { id: MARCADOR_SEED, clinicaId: CLINICA_FICTICIA_ID },
        });
      } else if (marcador.clinicaId !== CLINICA_FICTICIA_ID) throw new SeedRecusado();
      const clinica = await tx.clinica.findUniqueOrThrow({ where: { id: CLINICA_FICTICIA_ID } });
      if (!clinica.ativa) throw new SeedRecusado();
      const criados = { usuarios: 0, profissionais: 0, salas: 0 };
      for (const conta of CONTAS_FICTICIAS) {
        const existentes = await tx.usuario.findMany({
          where: { OR: [{ id: conta.id }, { email: conta.email }] },
          select: { id: true, clinicaId: true, email: true },
        });
        if (existentes.length) {
          if (
            existentes.length !== 1 ||
            existentes[0].id !== conta.id ||
            existentes[0].clinicaId !== CLINICA_FICTICIA_ID ||
            existentes[0].email !== conta.email
          )
            throw new SeedRecusado();
          continue;
        }
        const perfil = await tx.perfil.findUniqueOrThrow({ where: { codigo: conta.perfil } });
        await tx.usuario.create({
          data: {
            id: conta.id,
            clinicaId: CLINICA_FICTICIA_ID,
            nome: conta.nome,
            email: conta.email,
            senhaHash: await gerarHashSenha(config.senha),
            ativo: true,
            perfis: { create: { perfilId: perfil.id } },
          },
        });
        criados.usuarios++;
      }
      for (const p of PROFISSIONAIS_FICTICIOS) {
        const existentes = await tx.profissional.findMany({
          where: { OR: [{ id: p.id }, { usuarioId: p.conta.id }] },
        });
        if (existentes.length) {
          if (
            existentes.length !== 1 ||
            existentes[0].id !== p.id ||
            existentes[0].clinicaId !== CLINICA_FICTICIA_ID ||
            existentes[0].usuarioId !== p.conta.id
          )
            throw new SeedRecusado();
          continue;
        }
        await tx.profissional.create({
          data: {
            id: p.id,
            clinicaId: CLINICA_FICTICIA_ID,
            usuarioId: p.conta.id,
            nome: p.conta.nome,
            habilitacoes: {
              create: {
                especialidade: p.especialidade,
                conselho: p.conselho,
                regiao: 1,
                uf: "AL",
                numeroRegistro: p.numeroRegistro,
              },
            },
          },
        });
        criados.profissionais++;
      }
      for (const sala of SALAS_FICTICIAS) {
        const existentes = await tx.sala.findMany({
          where: { OR: [{ id: sala.id }, { clinicaId: CLINICA_FICTICIA_ID, nome: sala.nome }] },
        });
        if (existentes.length) {
          if (
            existentes.length !== 1 ||
            existentes[0].id !== sala.id ||
            existentes[0].clinicaId !== CLINICA_FICTICIA_ID
          )
            throw new SeedRecusado();
          continue;
        }
        await tx.sala.create({ data: { ...sala, clinicaId: CLINICA_FICTICIA_ID } });
        criados.salas++;
      }
      return criados;
    },
    { timeout: 20_000 },
  );
}
