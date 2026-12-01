import { randomBytes, randomUUID } from "node:crypto";
import { expect, it } from "vitest";
import { criarChaveiro } from "../../src/shared/crypto/campos";
import { importarTrilhaContatos } from "../../src/modules/privacidade/application/trilha-contatos";

function fixture() {
  const chaveiro = criarChaveiro({
    ativa: "trilha-v1",
    chaves: { "trilha-v1": randomBytes(32).toString("base64") },
  });
  const s = { id: randomUUID(), clinicaId: randomUUID(), pacienteId: randomUUID() };
  const trilha = {
    formato: 1 as const,
    solicitacaoOrigemId: randomUUID(),
    artefatoId: randomUUID(),
    envelope: "",
  };
  const contexto = {
    clinicaId: s.clinicaId,
    recurso: "exportacaoTitular" as const,
    solicitacaoId: trilha.solicitacaoOrigemId,
    registroId: trilha.artefatoId,
    campo: "conteudoCifrado" as const,
  };
  const conteudo = {
    formato: 1,
    finalidade: "reaplicacao_contatos",
    clinicaId: s.clinicaId,
    solicitacaoOrigemId: trilha.solicitacaoOrigemId,
    comandoOrigemId: randomUUID(),
    registro: {
      operacao: "contatos_removidos",
      categoria: "contatos",
      pacienteId: s.pacienteId,
      formatoDescarte: 1,
      removidos: 100,
      contatosRemovidosIds: Array.from({ length: 100 }, () => randomUUID()),
    },
  };
  trilha.envelope = JSON.stringify(
    chaveiro.cifrarExportacaoTitular(JSON.stringify(conteudo), contexto),
  );
  return { chaveiro, s, trilha, contexto, conteudo };
}
it("autentica lote de 100 IDs e cabe no transporte administrativo", () => {
  const f = fixture();
  expect(importarTrilhaContatos(f.s, f.trilha, f.chaveiro)).toMatchObject({
    operacao: "trilha_contatos_importada",
    executado: false,
    removidos: 100,
  });
  expect(
    Buffer.byteLength(
      JSON.stringify({
        acao: "importar_trilha_contatos",
        chavePedido: randomUUID(),
        id: f.s.id,
        versao: 1,
        categoria: "contatos",
        decisao: "elegivel",
        usuarioEsperadoId: randomUUID(),
        trilha: f.trilha,
      }),
    ),
  ).toBeLessThan(8192);
});
it("recusa paciente, clínica, finalidade, cifra e chave incompatíveis", () => {
  const f = fixture();
  const errada = criarChaveiro({
    ativa: "trilha-v1",
    chaves: { "trilha-v1": randomBytes(32).toString("base64") },
  });
  expect(() =>
    importarTrilhaContatos({ ...f.s, pacienteId: randomUUID() }, f.trilha, f.chaveiro),
  ).toThrow();
  expect(() =>
    importarTrilhaContatos({ ...f.s, clinicaId: randomUUID() }, f.trilha, f.chaveiro),
  ).toThrow();
  expect(() => importarTrilhaContatos(f.s, f.trilha, errada)).toThrow();
  const envelope = JSON.parse(f.trilha.envelope);
  envelope.tag = randomBytes(16).toString("base64");
  expect(() =>
    importarTrilhaContatos(f.s, { ...f.trilha, envelope: JSON.stringify(envelope) }, f.chaveiro),
  ).toThrow();
  const outroUso = f.chaveiro.cifrarExportacaoTitular(
    JSON.stringify({ ...f.conteudo, finalidade: "exportacao_paciente" }),
    f.contexto,
  );
  expect(() =>
    importarTrilhaContatos(f.s, { ...f.trilha, envelope: JSON.stringify(outroUso) }, f.chaveiro),
  ).toThrow();
});
