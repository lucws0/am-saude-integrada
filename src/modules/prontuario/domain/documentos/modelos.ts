import { createHash } from "node:crypto";
import { z } from "zod";
import { titulosDocumentos } from "./contratos";
/** Alterações nos campos, avisos ou renderização exigem nova versão/hash e validação. */
export function definirModeloDocumento(recurso: unknown, modelo: unknown) {
  const r = z.enum(["registroPsicologico", "fisioterapia"]).parse(recurso),
    m = z.enum(["declaracao", "atestado", "relatorio"]).parse(modelo);
  const definicao = {
    recurso: r,
    modelo: m,
    versao: 1,
    titulo: titulosDocumentos[m],
    campos: [
      "Clínica",
      "Paciente",
      "Emitente e conselho/registro",
      "Data do documento",
      "Finalidade",
      "Destinatário",
      "Texto profissional explícito",
    ],
    renderizador: "pdf-texto-v1",
    aviso: "Sem assinatura digital. A confirmação de tela não é assinatura digital qualificada.",
  };
  return {
    ...definicao,
    hashModelo: createHash("sha256").update(JSON.stringify(definicao)).digest("hex"),
  };
}
