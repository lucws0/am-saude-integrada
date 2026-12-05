"use client";
import { useEffect, useState, type FormEvent } from "react";
import type { ComplementosPaciente } from "@/modules/pacientes/application/complementos";
import { complementoMutacaoSchema } from "@/modules/pacientes/domain/complementos";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { mutacaoJson } from "@/shared/http/cliente";
import {
  CamposResponsavel,
  CamposExcecao,
  responsavelVazio,
  type DadosResponsavelForm,
  type DadosContatoForm,
} from "./campos-apoio";

type Tipo = "contato" | "responsavel" | "plano" | "excecao";
const br = (d: string) => d.slice(0, 10).split("-").reverse().join("/");
const telefoneLegivel = (valor: string) => valor.replace(/^(\d{2})(\d{4,5})(\d{4})$/, "($1) $2-$3");
const contatoVazio: DadosContatoForm = {
  nome: "",
  parentesco: "",
  telefone: "",
  email: "",
  emergencia: false,
};
const titulos = {
  contato: "Contato de apoio",
  responsavel: "Responsável legal",
  plano: "Convênio e plano",
  excecao: "Exceção de representação",
};
export function Complementos({
  pacienteId,
  podeEditar,
  podeAutorizarExcecao,
  aoEditar,
  aoAtualizar,
}: {
  pacienteId: string;
  podeEditar: boolean;
  podeAutorizarExcecao: boolean;
  aoEditar: (aberto: boolean) => void;
  aoAtualizar: () => Promise<void>;
}) {
  const [dados, setDados] = useState<ComplementosPaciente | null>(null),
    [erro, setErro] = useState(""),
    [ocupado, setOcupado] = useState(false);
  const [tipo, setTipo] = useState<Tipo | null>(null),
    [id, setId] = useState<string | undefined>();
  const [contato, setContato] = useState(contatoVazio),
    [responsavel, setResponsavel] = useState<DadosResponsavelForm>(responsavelVazio(""));
  const [plano, setPlano] = useState({ operadora: "", plano: "", matricula: "", validadeAte: "" }),
    [excecao, setExcecao] = useState({ justificativa: "", reavaliarEm: "" });
  const [erros, setErros] = useState<Record<string, string>>({}),
    [confirmacao, setConfirmacao] = useState<{
      acao: "inativar_contato" | "inativar_responsavel" | "inativar_plano" | "revogar_excecao";
      id: string;
    } | null>(null);
  useEffect(() => {
    const c = new AbortController();
    fetch(`/api/pacientes/${pacienteId}/complementos`, { cache: "no-store", signal: c.signal })
      .then(async (r) => {
        const d = await r.json();
        if (!r.ok) throw new Error(d.erro);
        setDados(d);
      })
      .catch((e) => {
        if (!c.signal.aborted)
          setErro(e instanceof Error ? e.message : "Não foi possível abrir os dados de apoio.");
      });
    return () => c.abort();
  }, [pacienteId]);
  function fechar() {
    setTipo(null);
    setId(undefined);
    setErros({});
    setErro("");
    aoEditar(false);
  }
  function abrir(t: Tipo) {
    setTipo(t);
    setId(undefined);
    setErro("");
    setErros({});
    aoEditar(true);
    setContato({ ...contatoVazio });
    setResponsavel(responsavelVazio(dados!.representacao.hoje));
    setPlano({ operadora: "", plano: "", matricula: "", validadeAte: "" });
    setExcecao({ justificativa: "", reavaliarEm: "" });
    requestAnimationFrame(() => document.getElementById("apoio-form-titulo")?.focus());
  }
  async function gravar(entrada: unknown) {
    const validado = complementoMutacaoSchema.safeParse(entrada);
    if (!validado.success) {
      setErro(validado.error.issues[0].message);
      setErros(
        Object.fromEntries(
          validado.error.issues
            .filter((i) => i.path[0] === "dados")
            .map((i) => [i.path[1], i.message]),
        ),
      );
      requestAnimationFrame(() => document.getElementById("erro-apoio")?.focus());
      return;
    }
    setOcupado(true);
    setErro("");
    try {
      await mutacaoJson(`/api/pacientes/${pacienteId}/complementos`, "PATCH", entrada);
      fechar();
      setConfirmacao(null);
      await aoAtualizar();
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Não foi possível salvar os dados de apoio.");
      setConfirmacao(null);
      requestAnimationFrame(() => document.getElementById("erro-apoio")?.focus());
    } finally {
      setOcupado(false);
    }
  }
  async function salvar(e: FormEvent) {
    e.preventDefault();
    if (!dados || !tipo) return;
    await gravar({
      acao: tipo === "excecao" ? "autorizar_excecao" : `salvar_${tipo}`,
      versao: dados.versao,
      ...(id ? { id } : {}),
      dados:
        tipo === "contato"
          ? contato
          : tipo === "responsavel"
            ? responsavel
            : tipo === "plano"
              ? plano
              : excecao,
    });
  }
  function campo(
    nome: string,
    label: string,
    valor: string,
    alterar: (v: string) => void,
    tipoInput = "text",
  ) {
    return (
      <div className="campo-paciente" key={nome}>
        <label htmlFor={`apoio-${nome}`}>{label}</label>
        <input
          id={`apoio-${nome}`}
          value={valor}
          onChange={(e) => alterar(e.target.value)}
          type={tipoInput}
          maxLength={
            nome === "email"
              ? 254
              : nome === "matricula"
                ? 80
                : nome === "parentesco"
                  ? 60
                  : nome === "operadora" || nome === "plano"
                    ? 100
                    : nome === "telefone"
                      ? 24
                      : 150
          }
          autoComplete="off"
          aria-invalid={Boolean(erros[nome])}
          aria-describedby={erros[nome] ? `apoio-${nome}-erro` : undefined}
        />
        {erros[nome] && (
          <small id={`apoio-${nome}-erro`} className="erro-campo-paciente">
            {erros[nome]}
          </small>
        )}
      </div>
    );
  }
  return (
    <section className="apoio-paciente" aria-labelledby="apoio-titulo" aria-busy={ocupado}>
      <h3 id="apoio-titulo">Rede de apoio e convênio</h3>
      {erro && (
        <p
          className="erro-pacientes"
          role="alert"
          aria-label="Erro nos dados de apoio"
          id="erro-apoio"
          tabIndex={-1}
        >
          {erro}
        </p>
      )}
      {!dados && !erro && <p role="status">Carregando contatos e representação…</p>}
      {!dados && erro && (
        <Botao aparencia="secundario" onClick={aoAtualizar}>
          Tentar novamente
        </Botao>
      )}
      {dados && (
        <>
          {dados.representacao.menor && (
            <p className={dados.representacao.regular ? "orientacao-pacientes" : "aviso-apoio"}>
              {dados.representacao.motivo === "responsavel"
                ? "Menor de idade · responsável vigente registrado."
                : dados.representacao.motivo === "excecao"
                  ? "Menor de idade · exceção registrada, com reavaliação prevista."
                  : "Representação pendente: registre responsável vigente ou solicite avaliação da administração."}
            </p>
          )}
          {!tipo && (
            <>
              <div className="titulo-apoio">
                <h4>Contatos e emergência</h4>
                {podeEditar && (
                  <Botao aparencia="discreto" onClick={() => abrir("contato")}>
                    Adicionar contato
                  </Botao>
                )}
              </div>
              <p className="orientacao-pacientes">
                Um contato não recebe poderes de representação nem acesso ao prontuário.
              </p>
              {!dados.contatos.some((c) => c.ativo) && (
                <p className="vazio-apoio">Nenhum contato ativo registrado.</p>
              )}
              <ul className="lista-apoio">
                {dados.contatos.map((c) => (
                  <li key={c.id}>
                    <strong>{c.nome}</strong>
                    <span>
                      {c.parentesco} · {c.telefone ? telefoneLegivel(c.telefone) : c.email}
                    </span>
                    <Selo tom={!c.ativo ? "neutro" : c.emergencia ? "aviso" : "informacao"}>
                      {!c.ativo ? "Inativo" : c.emergencia ? "Emergência" : "Contato"}
                    </Selo>
                    {podeEditar && c.ativo && (
                      <div className="acoes-paciente">
                        <Botao
                          aparencia="discreto"
                          onClick={() => {
                            abrir("contato");
                            setId(c.id);
                            setContato({
                              nome: c.nome,
                              parentesco: c.parentesco,
                              telefone: c.telefone ?? "",
                              email: c.email ?? "",
                              emergencia: c.emergencia,
                            });
                          }}
                        >
                          Editar contato
                        </Botao>
                        <Botao
                          aparencia="discreto"
                          onClick={() => setConfirmacao({ acao: "inativar_contato", id: c.id })}
                        >
                          Inativar contato
                        </Botao>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="titulo-apoio">
                <h4>Responsáveis legais</h4>
                {podeEditar && (
                  <Botao aparencia="discreto" onClick={() => abrir("responsavel")}>
                    Adicionar responsável
                  </Botao>
                )}
              </div>
              {!dados.responsaveis.some((r) => r.ativo) && (
                <p className="vazio-apoio">Nenhum responsável ativo registrado.</p>
              )}
              <ul className="lista-apoio">
                {dados.responsaveis.map((r) => (
                  <li key={r.id}>
                    <strong>{r.nome}</strong>
                    <span>
                      {r.parentesco} · {r.telefone ? telefoneLegivel(r.telefone) : r.email}
                    </span>
                    <Selo
                      tom={
                        !r.ativo
                          ? "neutro"
                          : r.validadeAte && r.validadeAte < dados.representacao.hoje
                            ? "aviso"
                            : "informacao"
                      }
                    >
                      {!r.ativo
                        ? "Anterior"
                        : r.validadeAte && r.validadeAte < dados.representacao.hoje
                          ? "Poderes vencidos"
                          : "Responsável registrado"}
                    </Selo>
                    <span>
                      Conferência: {br(r.verificadoEm)} · {r.verificacaoReferencia}
                    </span>
                    {r.validadeAte && <span>Validade: {br(r.validadeAte)}</span>}
                    {r.restricoes && <span>Restrições: {r.restricoes}</span>}
                    {podeEditar && r.ativo && (
                      <div className="acoes-paciente">
                        <Botao
                          aparencia="discreto"
                          onClick={() => {
                            abrir("responsavel");
                            setId(r.id);
                            setResponsavel({
                              nome: r.nome,
                              parentesco: r.parentesco,
                              tipo: r.tipo,
                              verificacaoReferencia: r.verificacaoReferencia,
                              verificadoEm: r.verificadoEm,
                              telefone: r.telefone ?? "",
                              email: r.email ?? "",
                              validadeAte: r.validadeAte ?? "",
                              restricoes: r.restricoes ?? "",
                            });
                          }}
                        >
                          Atualizar responsável
                        </Botao>
                        <Botao
                          aparencia="discreto"
                          onClick={() => setConfirmacao({ acao: "inativar_responsavel", id: r.id })}
                        >
                          Inativar responsável
                        </Botao>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              <div className="titulo-apoio">
                <h4>Convênios e planos</h4>
                {podeEditar && (
                  <Botao aparencia="discreto" onClick={() => abrir("plano")}>
                    Adicionar plano
                  </Botao>
                )}
              </div>
              {!dados.planos.some((p) => p.ativo) && (
                <p className="vazio-apoio">Sem plano registrado. Nenhuma cobrança é gerada aqui.</p>
              )}
              <ul className="lista-apoio">
                {dados.planos.map((p) => (
                  <li key={p.id}>
                    <strong>
                      {p.operadora} · {p.plano}
                    </strong>
                    <span>Matrícula: {p.matricula}</span>
                    <span>Validade: {p.validadeAte ? br(p.validadeAte) : "Não informada"}</span>
                    <Selo
                      tom={
                        !p.ativo
                          ? "neutro"
                          : p.validadeAte && p.validadeAte < dados.representacao.hoje
                            ? "aviso"
                            : "informacao"
                      }
                    >
                      {!p.ativo
                        ? "Inativo"
                        : p.validadeAte && p.validadeAte < dados.representacao.hoje
                          ? "Vencido"
                          : "Plano registrado"}
                    </Selo>
                    {podeEditar && p.ativo && (
                      <div className="acoes-paciente">
                        <Botao
                          aparencia="discreto"
                          onClick={() => {
                            abrir("plano");
                            setId(p.id);
                            setPlano({
                              operadora: p.operadora,
                              plano: p.plano,
                              matricula: p.matricula,
                              validadeAte: p.validadeAte ?? "",
                            });
                          }}
                        >
                          Editar plano
                        </Botao>
                        <Botao
                          aparencia="discreto"
                          onClick={() => setConfirmacao({ acao: "inativar_plano", id: p.id })}
                        >
                          Inativar plano
                        </Botao>
                      </div>
                    )}
                  </li>
                ))}
              </ul>
              {(dados.representacao.menor || dados.excecoes.length > 0) && (
                <>
                  <div className="titulo-apoio">
                    <h4>Exceções de representação</h4>
                    {podeAutorizarExcecao && (
                      <Botao aparencia="discreto" onClick={() => abrir("excecao")}>
                        Registrar exceção
                      </Botao>
                    )}
                  </div>
                  <ul className="lista-apoio">
                    {dados.excecoes.map((e) => (
                      <li key={e.id}>
                        <strong>
                          {e.revogadaEm
                            ? "Exceção encerrada"
                            : e.reavaliarEm < dados.representacao.hoje
                              ? "Reavaliação pendente"
                              : "Exceção registrada"}
                        </strong>
                        <span>{e.justificativa}</span>
                        <span>Reavaliar em {br(e.reavaliarEm)}</span>
                        {podeAutorizarExcecao && !e.revogadaEm && (
                          <Botao
                            aparencia="discreto"
                            onClick={() => setConfirmacao({ acao: "revogar_excecao", id: e.id })}
                          >
                            Encerrar exceção
                          </Botao>
                        )}
                      </li>
                    ))}
                  </ul>
                </>
              )}
            </>
          )}
          {tipo && (
            <form className="form-apoio" onSubmit={salvar} noValidate>
              <h4 id="apoio-form-titulo" tabIndex={-1}>
                {id ? "Atualizar" : "Registrar"} · {titulos[tipo]}
              </h4>
              <fieldset disabled={ocupado}>
                <legend className="sr-only">{titulos[tipo]}</legend>
                {tipo === "responsavel" ? (
                  <CamposResponsavel
                    dados={responsavel}
                    alterar={setResponsavel}
                    prefixo="apoio-responsavel"
                    erros={erros}
                  />
                ) : tipo === "excecao" ? (
                  <CamposExcecao
                    dados={excecao}
                    alterar={setExcecao}
                    prefixo="apoio-excecao"
                    erros={erros}
                  />
                ) : (
                  <div className="campos-pacientes">
                    {tipo === "contato" ? (
                      <>
                        {campo("nome", "Nome do contato", contato.nome, (v) =>
                          setContato({ ...contato, nome: v }),
                        )}
                        {campo("parentesco", "Parentesco ou vínculo", contato.parentesco, (v) =>
                          setContato({ ...contato, parentesco: v }),
                        )}
                        {campo(
                          "telefone",
                          "Telefone do contato",
                          contato.telefone,
                          (v) => setContato({ ...contato, telefone: v }),
                          "tel",
                        )}
                        {campo(
                          "email",
                          "E-mail do contato",
                          contato.email,
                          (v) => setContato({ ...contato, email: v }),
                          "email",
                        )}
                        <label className="confirmar-duplicidade campo-amplo">
                          <input
                            type="checkbox"
                            checked={contato.emergencia}
                            onChange={(e) =>
                              setContato({ ...contato, emergencia: e.target.checked })
                            }
                          />
                          Contato de emergência
                        </label>
                      </>
                    ) : (
                      <>
                        {campo("operadora", "Operadora / convênio", plano.operadora, (v) =>
                          setPlano({ ...plano, operadora: v }),
                        )}
                        {campo("plano", "Nome do plano", plano.plano, (v) =>
                          setPlano({ ...plano, plano: v }),
                        )}
                        {campo("matricula", "Matrícula", plano.matricula, (v) =>
                          setPlano({ ...plano, matricula: v }),
                        )}
                        {campo(
                          "validadeAte",
                          "Validade do plano (opcional)",
                          plano.validadeAte,
                          (v) => setPlano({ ...plano, validadeAte: v }),
                          "date",
                        )}
                      </>
                    )}
                  </div>
                )}
              </fieldset>
              <div className="acoes-paciente">
                <Botao type="submit" disabled={ocupado}>
                  {ocupado ? "Salvando…" : "Salvar dados de apoio"}
                </Botao>
                <Botao aparencia="discreto" onClick={fechar} disabled={ocupado}>
                  Cancelar dados de apoio
                </Botao>
              </div>
            </form>
          )}
          <Dialogo
            aberto={Boolean(confirmacao)}
            titulo="Confirmar alteração?"
            descricao="O registro deixará de estar ativo. O histórico administrativo será preservado."
            aoFechar={() => {
              if (!ocupado) setConfirmacao(null);
            }}
          >
            <div className="acoes-paciente">
              <Botao aparencia="secundario" disabled={ocupado} onClick={() => setConfirmacao(null)}>
                Voltar
              </Botao>
              <Botao
                disabled={ocupado}
                onClick={() => gravar({ ...confirmacao, versao: dados.versao })}
              >
                {ocupado ? "Atualizando…" : "Confirmar alteração"}
              </Botao>
            </div>
          </Dialogo>
        </>
      )}
    </section>
  );
}
