"use client";
export type DadosContatoForm = {
  nome: string;
  parentesco: string;
  telefone: string;
  email: string;
  emergencia: boolean;
};
export type DadosResponsavelForm = Omit<DadosContatoForm, "emergencia"> & {
  tipo: string;
  verificacaoReferencia: string;
  verificadoEm: string;
  validadeAte: string;
  restricoes: string;
};
export const responsavelVazio = (hoje: string): DadosResponsavelForm => ({
  nome: "",
  parentesco: "",
  telefone: "",
  email: "",
  tipo: "mae",
  verificacaoReferencia: "",
  verificadoEm: hoje,
  validadeAte: "",
  restricoes: "",
});
const nomes: Record<string, string> = {
  nome: "Nome",
  parentesco: "Parentesco ou vínculo",
  telefone: "Telefone",
  email: "E-mail",
  verificacaoReferencia: "Referência da conferência dos poderes",
  verificadoEm: "Data da conferência",
  validadeAte: "Validade dos poderes (opcional)",
  restricoes: "Restrições administrativas (opcional)",
};
export function CamposResponsavel({
  dados,
  alterar,
  prefixo,
  erros = {},
}: {
  dados: DadosResponsavelForm;
  alterar: (d: DadosResponsavelForm) => void;
  prefixo: string;
  erros?: Record<string, string>;
}) {
  function campo(c: keyof DadosResponsavelForm) {
    const id = `${prefixo}-${c}`;
    return (
      <div
        className={
          c === "nome" || c === "verificacaoReferencia" || c === "restricoes"
            ? "campo-paciente campo-amplo"
            : "campo-paciente"
        }
        key={c}
      >
        <label htmlFor={id}>{nomes[c]}</label>
        <input
          id={id}
          value={dados[c]}
          type={
            c === "verificadoEm" || c === "validadeAte"
              ? "date"
              : c === "email"
                ? "email"
                : c === "telefone"
                  ? "tel"
                  : "text"
          }
          maxLength={
            c === "restricoes"
              ? 1000
              : c === "verificacaoReferencia"
                ? 200
                : c === "parentesco"
                  ? 60
                  : c === "email"
                    ? 254
                    : c === "telefone"
                      ? 24
                      : 150
          }
          aria-invalid={Boolean(erros[c])}
          aria-describedby={erros[c] ? `${id}-erro` : undefined}
          autoComplete="off"
          onChange={(e) => alterar({ ...dados, [c]: e.target.value })}
        />
        {erros[c] && (
          <small id={`${id}-erro`} className="erro-campo-paciente">
            {erros[c]}
          </small>
        )}
      </div>
    );
  }
  return (
    <>
      <div className="campos-pacientes">
        {(["nome", "parentesco", "telefone", "email"] as const).map(campo)}
        <div className="campo-paciente">
          <label htmlFor={`${prefixo}-tipo`}>Tipo de representação</label>
          <select
            id={`${prefixo}-tipo`}
            value={dados.tipo}
            onChange={(e) => alterar({ ...dados, tipo: e.target.value })}
          >
            <option value="mae">Mãe</option>
            <option value="pai">Pai</option>
            <option value="tutor">Tutor(a)</option>
            <option value="curador">Curador(a)</option>
            <option value="outro">Outro</option>
          </select>
        </div>
        {(["verificadoEm", "verificacaoReferencia", "validadeAte", "restricoes"] as const).map(
          campo,
        )}
      </div>
      <p className="orientacao-pacientes">
        Registre a conferência dos poderes e suas restrições. Não inclua informações clínicas nestes
        campos.
      </p>
    </>
  );
}
export function CamposExcecao({
  dados,
  alterar,
  prefixo,
  erros = {},
}: {
  dados: { justificativa: string; reavaliarEm: string };
  alterar: (d: { justificativa: string; reavaliarEm: string }) => void;
  prefixo: string;
  erros?: Record<string, string>;
}) {
  return (
    <div className="campos-pacientes">
      <div className="campo-paciente campo-amplo">
        <label htmlFor={`${prefixo}-justificativa`}>Justificativa administrativa *</label>
        <textarea
          id={`${prefixo}-justificativa`}
          rows={3}
          required
          minLength={20}
          value={dados.justificativa}
          maxLength={1000}
          aria-invalid={Boolean(erros.justificativa)}
          aria-describedby={`${prefixo}-justificativa-ajuda${erros.justificativa ? ` ${prefixo}-justificativa-erro` : ""}`}
          onChange={(e) => alterar({ ...dados, justificativa: e.target.value })}
        />
        <small id={`${prefixo}-justificativa-ajuda`}>
          Use ao menos 20 caracteres. Descreva a situação sem diagnósticos ou anotações clínicas.
        </small>
        {erros.justificativa && (
          <small id={`${prefixo}-justificativa-erro`} className="erro-campo-paciente">
            {erros.justificativa}
          </small>
        )}
      </div>
      <div className="campo-paciente">
        <label htmlFor={`${prefixo}-reavaliarEm`}>Data de reavaliação *</label>
        <input
          id={`${prefixo}-reavaliarEm`}
          type="date"
          required
          value={dados.reavaliarEm}
          aria-invalid={Boolean(erros.reavaliarEm)}
          aria-describedby={erros.reavaliarEm ? `${prefixo}-reavaliarEm-erro` : undefined}
          onChange={(e) => alterar({ ...dados, reavaliarEm: e.target.value })}
        />
        {erros.reavaliarEm && (
          <small id={`${prefixo}-reavaliarEm-erro`} className="erro-campo-paciente">
            {erros.reavaliarEm}
          </small>
        )}
      </div>
    </div>
  );
}
