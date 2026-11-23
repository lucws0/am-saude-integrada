"use client";

import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import type { criarConsultaInadimplencia } from "@/modules/financeiro/application/inadimplencia";

import {
  consultaInadimplenciaSchema,
  type ConsultaInadimplencia,
} from "@/modules/financeiro/domain/inadimplencia";
import { metodosPagamento } from "@/modules/financeiro/domain/pagamentos";

type Filtros = Omit<ConsultaInadimplencia, "depois">;
const camposVazios = { pacienteId: "", profissionalId: "", inicio: "", fim: "", metodo: "" };
const nomesMetodo = { pix: "Pix", cartao: "Cartão", dinheiro: "Dinheiro", convenio: "Convênio" };
type Lista = Awaited<ReturnType<ReturnType<typeof criarConsultaInadimplencia>["listar"]>>;
const moeda = new Intl.NumberFormat("pt-BR", { style: "currency", currency: "BRL" });
const dataCivil = (data: string) => data.split("-").reverse().join("/");
const curto = (id: string) => id.slice(0, 8);

export function PainelInadimplencia() {
  const [entrada, setEntrada] = useState(camposVazios);
  const [filtro, setFiltro] = useState<Filtros>({});
  const [lista, setLista] = useState<Lista | null>(null);
  const [carregando, setCarregando] = useState(true);
  const [erro, setErro] = useState("");
  const [erroFormulario, setErroFormulario] = useState("");
  const [aviso, setAviso] = useState("");
  const [sessaoExpirada, setSessaoExpirada] = useState(false);
  const [consulta, setConsulta] = useState<{ filtros: Filtros; depois: string; rodada: number }>({
    filtros: {},
    depois: "",
    rodada: 0,
  });
  const regiao = useRef<HTMLElement>(null);

  useEffect(() => {
    const controle = new AbortController();
    async function carregar() {
      try {
        const parametros = new URLSearchParams();
        for (const [chave, valor] of Object.entries(consulta.filtros)) parametros.set(chave, valor);
        if (consulta.depois) parametros.set("depois", consulta.depois);
        const resposta = await fetch(`/api/financeiro/inadimplencia?${parametros}`, {
          signal: controle.signal,
          cache: "no-store",
          credentials: "same-origin",
        });
        if (controle.signal.aborted) return;
        if (resposta.status === 403 && consulta.depois) {
          setAviso(
            "A continuação foi recusada. A cobrança usada como referência pode ter sido quitada, cancelada ou saído deste filtro; sua permissão também pode ter mudado. Reiniciamos a consulta na primeira página.",
          );
          setConsulta((atual) => ({ ...atual, depois: "" }));
          return;
        }
        if (!resposta.ok) {
          setSessaoExpirada(resposta.status === 401);
          setErro(
            resposta.status === 401
              ? "Sua sessão expirou. Entre novamente para consultar."
              : resposta.status === 403
                ? "Consulta não autorizada. Confira seu acesso e os IDs de paciente e profissional."
                : resposta.status === 400
                  ? "Confira os IDs completos, as datas de vencimento e o método informado."
                  : "Não foi possível consultar a inadimplência. Tente novamente.",
          );
          setCarregando(false);
          return;
        }
        const dados: Lista = await resposta.json();
        if (controle.signal.aborted) return;
        setLista(dados);
        setCarregando(false);
        if (consulta.rodada > 0) regiao.current?.focus();
      } catch {
        if (controle.signal.aborted) return;
        setErro(
          "Não foi possível consultar a inadimplência. Verifique a conexão e tente novamente.",
        );
        setCarregando(false);
      }
    }
    void carregar();
    return () => controle.abort();
  }, [consulta]);

  function consultar(filtros: Filtros, depois = "") {
    setLista(null);
    setErro("");
    setErroFormulario("");
    setAviso("");
    setSessaoExpirada(false);
    setCarregando(true);
    setFiltro(filtros);
    setConsulta((atual) => ({ filtros, depois, rodada: atual.rodada + 1 }));
  }

  return (
    <div className="painel-precos painel-inadimplencia">
      <form
        className="filtro-precos"
        onSubmit={(evento) => {
          evento.preventDefault();
          const validacao = consultaInadimplenciaSchema.safeParse(
            Object.fromEntries(
              Object.entries(entrada)
                .map(([chave, valor]) => [chave, valor.trim()])
                .filter(([, valor]) => valor !== ""),
            ),
          );
          if (!validacao.success) {
            setErroFormulario(
              "Confira os UUIDs completos e as datas. O vencimento final deve ser igual ou posterior ao inicial.",
            );
            return;
          }
          consultar(validacao.data);
        }}
      >
        <fieldset
          disabled={carregando}
          aria-describedby={erroFormulario ? "erro-filtros-inadimplencia" : undefined}
        >
          <legend>Filtrar cobranças em atraso</legend>
          <label htmlFor="paciente-inadimplencia">ID do paciente (opcional)</label>
          <input
            id="paciente-inadimplencia"
            value={entrada.pacienteId}
            onChange={(evento) => setEntrada({ ...entrada, pacienteId: evento.target.value })}
            aria-describedby="ajuda-id-inadimplencia"
            autoComplete="off"
            spellCheck={false}
            disabled={carregando}
          />
          <p id="ajuda-id-inadimplencia" className="ajuda-cobranca">
            Informe o UUID completo ou deixe em branco para consultar todos os pacientes
            autorizados.
          </p>
          <label htmlFor="profissional-inadimplencia">ID do profissional (opcional)</label>
          <input
            id="profissional-inadimplencia"
            value={entrada.profissionalId}
            onChange={(evento) => setEntrada({ ...entrada, profissionalId: evento.target.value })}
            aria-describedby="ajuda-profissional-inadimplencia"
            autoComplete="off"
            spellCheck={false}
          />
          <p id="ajuda-profissional-inadimplencia" className="ajuda-cobranca">
            Informe o UUID completo. Seleciona cobranças com ao menos um item do profissional, pelo
            preço registrado, pacote ou contrato mensal. O saldo exibido é o da cobrança inteira.
          </p>
          <div className="periodo-inadimplencia">
            <div>
              <label htmlFor="inicio-inadimplencia">Vencimento de (opcional)</label>
              <input
                id="inicio-inadimplencia"
                type="date"
                min="0001-01-01"
                max="9999-12-31"
                value={entrada.inicio}
                onChange={(evento) => setEntrada({ ...entrada, inicio: evento.target.value })}
                aria-describedby="ajuda-periodo-inadimplencia"
              />
            </div>
            <div>
              <label htmlFor="fim-inadimplencia">Vencimento até (opcional)</label>
              <input
                id="fim-inadimplencia"
                type="date"
                min="0001-01-01"
                max="9999-12-31"
                value={entrada.fim}
                onChange={(evento) => setEntrada({ ...entrada, fim: evento.target.value })}
                aria-describedby="ajuda-periodo-inadimplencia"
              />
            </div>
          </div>
          <p id="ajuda-periodo-inadimplencia" className="ajuda-cobranca">
            As duas datas são inclusivas. Você pode informar apenas uma. Anos de 0001 a 9999, sem
            limite de duração; somente cobranças já vencidas aparecem.
          </p>
          <label htmlFor="metodo-inadimplencia">Método de pagamento já recebido</label>
          <select
            id="metodo-inadimplencia"
            value={entrada.metodo}
            onChange={(evento) => setEntrada({ ...entrada, metodo: evento.target.value })}
            aria-describedby="ajuda-metodo-inadimplencia"
          >
            <option value="">Todos, inclusive sem pagamento</option>
            {metodosPagamento.map((metodo) => (
              <option key={metodo} value={metodo}>
                {nomesMetodo[metodo]}
              </option>
            ))}
          </select>
          <p id="ajuda-metodo-inadimplencia" className="ajuda-cobranca">
            Um método selecionado exige pagamento alocado e não estornado por esse método. Não
            indica como o saldo será pago. Sem seleção, cobranças sem pagamento continuam visíveis.
          </p>
          <div className="acoes-inadimplencia">
            <button className="primario-precos" disabled={carregando}>
              Consultar atrasos
            </button>
            <button
              type="button"
              disabled={
                carregando || (!Object.values(entrada).some(Boolean) && !Object.keys(filtro).length)
              }
              onClick={() => {
                setEntrada(camposVazios);
                consultar({});
              }}
            >
              Limpar filtros
            </button>
          </div>
          {erroFormulario && (
            <p id="erro-filtros-inadimplencia" role="alert">
              {erroFormulario}
            </p>
          )}
        </fieldset>
      </form>
      <section ref={regiao} tabIndex={-1} aria-labelledby="titulo-atrasos" aria-busy={carregando}>
        <h2 id="titulo-atrasos">Cobranças em atraso</h2>
        <p className="ajuda-cobranca">
          Ordenadas por vencimento, das mais antigas para as mais recentes. Os IDs abreviados são
          referências administrativas; os IDs completos estão disponíveis em cada item.
        </p>
        <p className="ajuda-cobranca">
          {Object.keys(filtro).length ? "Filtros aplicados:" : "Sem filtros adicionais."}
          {filtro.pacienteId && ` Paciente: ${filtro.pacienteId}.`}
          {filtro.profissionalId && ` Profissional: ${filtro.profissionalId}.`}
          {filtro.inicio && ` Vencimento de ${dataCivil(filtro.inicio)}.`}
          {filtro.fim && ` Vencimento até ${dataCivil(filtro.fim)}.`}
          {filtro.metodo && ` Pagamento não estornado: ${nomesMetodo[filtro.metodo]}.`}
        </p>
        {aviso && (
          <p className="orientacao-precos" role="status">
            {aviso}
          </p>
        )}
        {carregando && <p role="status">Consultando cobranças em atraso…</p>}
        {erro && (
          <div role="alert">
            <p>{erro}</p>
            {sessaoExpirada ? (
              <Link href="/login">Entrar novamente</Link>
            ) : (
              <button type="button" onClick={() => consultar(filtro)}>
                Tentar novamente desde o início
              </button>
            )}
          </div>
        )}
        {lista && (
          <>
            <p className="fuso-precos">
              Hoje na clínica: {dataCivil(lista.hoje)} · Fuso: {lista.fusoHorario}
            </p>
            <p role="status">
              {lista.itens.length
                ? `${lista.itens.length} cobrança(s) nesta página. Não representa o total de atrasos.`
                : "Nenhuma cobrança em atraso neste recorte."}
            </p>
            {!lista.itens.length && (
              <p>
                Não há cobranças vencidas com saldo positivo para o filtro consultado. Você pode
                limpar o filtro ou consultar novamente.
              </p>
            )}
            <ul className="lista-inadimplencia">
              {lista.itens.map((item) => (
                <li key={item.id}>
                  <h3>Cobrança {curto(item.id)}</h3>
                  <p>Paciente {curto(item.pacienteId)}</p>
                  <dl className="valores-inadimplencia">
                    <div>
                      <dt>Vencimento</dt>
                      <dd>{dataCivil(item.vencimento)}</dd>
                    </div>
                    <div>
                      <dt>Dias em atraso</dt>
                      <dd>{item.diasEmAtraso}</dd>
                    </div>
                    <div>
                      <dt>Saldo a receber</dt>
                      <dd>{moeda.format(item.saldoCentavos / 100)}</dd>
                    </div>
                  </dl>
                  <details>
                    <summary>Ver IDs completos</summary>
                    <p>Cobrança: {item.id}</p>
                    <p>Paciente: {item.pacienteId}</p>
                  </details>
                </li>
              ))}
            </ul>
            <div className="acoes-inadimplencia">
              <button
                type="button"
                disabled={!lista.proximo}
                onClick={() => consultar(filtro, lista.proximo ?? "")}
              >
                Próxima página
              </button>
              <button type="button" onClick={() => consultar(filtro)}>
                Atualizar desde o início
              </button>
            </div>
            <p className="ajuda-cobranca">
              {lista.proximo ? "Há mais cobranças para consultar." : "Fim desta consulta."}{" "}
              Recebimentos, estornos e a passagem do dia podem alterar a lista. A atualização é
              manual.
            </p>
          </>
        )}
      </section>
    </div>
  );
}
