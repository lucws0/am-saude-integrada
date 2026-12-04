"use client";
import { useRef, useState } from "react";
import { FalhaRequisicao, mutacaoJson } from "@/shared/http/cliente";
import type { criarGestaoAutomacaoAvulsas } from "@/modules/financeiro/application/automacao-avulsas/gestao";
type Gestao = ReturnType<typeof criarGestaoAutomacaoAvulsas>;
type Lista = Awaited<ReturnType<Gestao["listar"]>>;
type Conferencia = Awaited<ReturnType<Gestao["conferir"]>>;
type Pedido = { acao: string; usuarioEsperadoId: string; comando: unknown };
export function Configurador({ inicial, usuarioId }: { inicial: Lista; usuarioId: string }) {
  const [lista, setLista] = useState(inicial),
    [conferencia, setConferencia] = useState<Conferencia | null>(null);
  const [mensagem, setMensagem] = useState(""),
    [falhou, setFalhou] = useState(false),
    [etapaMensagem, setEtapaMensagem] = useState<"salvar" | "lista" | "ativar">("salvar"),
    [ocupado, setOcupado] = useState(false),
    [pendente, setPendente] = useState<Pedido | null>(null);
  const trava = useRef(false);
  async function enviar(pedido: Pedido) {
    if (trava.current) return;
    trava.current = true;
    setOcupado(true);
    setMensagem("");
    setFalhou(false);
    setEtapaMensagem(
      pedido.acao === "salvar" ? "salvar" : pedido.acao === "conferir" ? "lista" : "ativar",
    );
    setPendente(pedido);
    try {
      const resposta = await mutacaoJson<Conferencia>(
        "/api/financeiro/automacao-avulsas",
        "POST",
        pedido,
      );
      if (pedido.acao === "conferir") setConferencia(resposta);
      else {
        setConferencia(null);
        setMensagem(
          pedido.acao === "salvar"
            ? "Revisão registrada. Confira antes de ativar."
            : "Ativação técnica registrada. Execução automática continua bloqueada.",
        );
      }
      setPendente(null);
      const r = await fetch("/api/financeiro/automacao-avulsas", { cache: "no-store" });
      if (r.ok) setLista(await r.json());
    } catch (e) {
      setFalhou(true);
      if (e instanceof FalhaRequisicao && e.status < 500) {
        setPendente(null);
        setConferencia(null);
      }
      setMensagem(
        e instanceof Error ? e.message : "Pedido sem confirmação. Reenvie o mesmo pedido.",
      );
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  const feedback = (ocupado || mensagem) && (
    <p
      role={falhou && !ocupado ? "alert" : "status"}
      className={!falhou && mensagem ? "operacao-sucesso" : undefined}
    >
      {ocupado ? "Conferindo…" : mensagem}
    </p>
  );
  const retentativa = pendente && !ocupado && (
    <button onClick={() => void enviar(pendente)}>Reenviar o mesmo pedido</button>
  );
  return (
    <>
      <section aria-labelledby="legado">
        <h2 id="legado">Diagnóstico global</h2>
        <p>
          Itens sem origem: {lista.legado.itensSemOrigem}. Cobranças sem itens:{" "}
          {lista.legado.cobrancasSemItens}.
        </p>
        <p>
          Conflito de coberturas: {lista.legado.conflitoCoberturas ? "sim" : "não"}. Proteção
          global: {lista.legado.politicaGlobalAtiva ? "ativa" : "inativa"}.
        </p>
        <p>
          A lista mostra até 20 configurações recentes. Resultado vazio não certifica ausência de
          backlog.
        </p>
      </section>
      <form
        onSubmit={(e) => {
          e.preventDefault();
          const f = new FormData(e.currentTarget),
            texto = (k: string) => String(f.get(k) ?? "");
          void enviar({
            acao: "salvar",
            usuarioEsperadoId: usuarioId,
            comando: {
              chavePedido: crypto.randomUUID(),
              versaoEsperada: Number(texto("versaoEsperada")),
              condicoes: {
                eventoId: texto("eventoId"),
                pacienteId: texto("pacienteId"),
                servicoId: texto("servicoId"),
                profissionalId: texto("profissionalId"),
                versaoSessao: Number(texto("versaoSessao")),
                regraPrecoId: texto("regraPrecoId"),
                valorCentavos: Number(texto("valorCentavos")),
                pagador:
                  texto("pagador") === "responsavel"
                    ? { tipo: "responsavel", responsavelId: texto("responsavelId") }
                    : { tipo: texto("pagador") },
                vencimento: texto("vencimento"),
                confirmarPagadorVerificado: f.get("verificado") === "on",
                escopo: "evento_unico",
              },
            },
          });
        }}
      >
        <h2>Registrar condições explícitas</h2>
        <p>
          Use as referências da sessão e da tabela de preços conferidas. Nenhum dado ausente será
          deduzido.
        </p>
        <fieldset disabled={ocupado || !!pendente}>
          <legend>Escopo e preço</legend>
          {[
            ["eventoId", "Evento de conclusão"],
            ["pacienteId", "Paciente"],
            ["servicoId", "Serviço"],
            ["profissionalId", "Profissional"],
            ["regraPrecoId", "Regra de preço"],
          ].map(([nome, rotulo]) => (
            <label key={nome}>
              {rotulo} (UUID)
              <input name={nome} required autoComplete="off" />
            </label>
          ))}
          <label>
            Versão da sessão
            <input name="versaoSessao" type="number" min="2" step="1" required />
          </label>
          <label>
            Revisão anterior da configuração (0 para nova)
            <input name="versaoEsperada" type="number" min="0" step="1" defaultValue="0" required />
          </label>
          <label>
            Preço conferido em centavos
            <input name="valorCentavos" type="number" min="1" step="1" required />
          </label>
          <label>
            Vencimento explícito
            <input name="vencimento" type="date" required />
          </label>
          <label>
            Quem é o pagador?
            <select name="pagador" defaultValue="" required>
              <option value="" disabled>
                Selecione explicitamente
              </option>
              <option value="paciente">Paciente</option>
              <option value="responsavel">Responsável</option>
            </select>
          </label>
          <label>
            Responsável pagador (UUID; obrigatório quando selecionado)
            <input name="responsavelId" autoComplete="off" />
          </label>
          <label>
            <input name="verificado" type="checkbox" required />
            Verifiquei o pagador e confirmo as condições deste evento.
          </label>
          <button type="submit">Registrar revisão</button>
        </fieldset>
      </form>
      {etapaMensagem === "salvar" && (
        <>
          {feedback}
          {retentativa}
        </>
      )}
      <section>
        <h2>Configurações recentes</h2>
        {!lista.configuracoes.length && <p>Nenhuma configuração registrada.</p>}
        <ul>
          {lista.configuracoes.map((c) => (
            <li key={c.id}>
              Evento {c.eventoId} · revisão {c.versao} ·{" "}
              {c.ativacaoTecnicaRegistrada
                ? "Ativação técnica registrada; execução bloqueada"
                : "Aguardando ativação técnica"}{" "}
              <button
                disabled={ocupado || !!pendente}
                onClick={() => {
                  setConferencia(null);
                  void enviar({
                    acao: "conferir",
                    usuarioEsperadoId: usuarioId,
                    comando: { configuracaoId: c.id },
                  });
                }}
              >
                Conferir revisão {c.versao}
              </button>
            </li>
          ))}
        </ul>
        {lista.proximo && (
          <button
            disabled={ocupado || !!pendente}
            onClick={async () => {
              if (trava.current) return;
              trava.current = true;
              setOcupado(true);
              setConferencia(null);
              setEtapaMensagem("lista");
              setMensagem("");
              setFalhou(false);
              try {
                const r = await fetch(`/api/financeiro/automacao-avulsas?depois=${lista.proximo}`, {
                  cache: "no-store",
                });
                if (!r.ok) throw new Error("Consulta indisponível. Atualize a página.");
                setLista(await r.json());
              } catch (e) {
                setFalhou(true);
                setMensagem(e instanceof Error ? e.message : "Consulta indisponível.");
              } finally {
                trava.current = false;
                setOcupado(false);
              }
            }}
          >
            Configurações anteriores
          </button>
        )}
        {etapaMensagem === "lista" && (
          <>
            {feedback}
            {retentativa}
          </>
        )}
      </section>
      {conferencia && (
        <section>
          <h2>Conferência atual</h2>
          <dl>
            {Object.entries(conferencia.condicoes)
              .filter(([k]) => k !== "pagador")
              .map(([k, v]) => (
                <div key={k}>
                  <dt>
                    {(
                      {
                        eventoId: "Evento de conclusão",
                        pacienteId: "Paciente",
                        servicoId: "Serviço",
                        profissionalId: "Profissional",
                        regraPrecoId: "Regra de preço",
                        versaoSessao: "Versão da sessão",
                        valorCentavos: "Preço em centavos",
                        vencimento: "Vencimento",
                        confirmarPagadorVerificado: "Pagador verificado pelo administrador",
                        escopo: "Escopo",
                      } as Record<string, string>
                    )[k] ?? k}
                  </dt>
                  <dd>{String(v)}</dd>
                </div>
              ))}
          </dl>
          <p>
            Pagador: {conferencia.condicoes.pagador.tipo}
            {conferencia.condicoes.pagador.tipo === "responsavel"
              ? ` · ${conferencia.condicoes.pagador.responsavelId}`
              : ""}
            .
          </p>
          <form
            onSubmit={(e) => {
              e.preventDefault();
              void enviar({
                acao: "ativar",
                usuarioEsperadoId: usuarioId,
                comando: {
                  chavePedido: crypto.randomUUID(),
                  configuracaoId: conferencia.configuracaoId,
                  fonteConferida: conferencia.fonteConferida,
                  confirmarCondicoes: true,
                  confirmarSomenteAtivacaoTecnica: true,
                },
              });
            }}
          >
            <label>
              <input type="checkbox" required disabled={ocupado || !!pendente} />
              Conferi as condições e autorizo somente o registro de ativação técnica. A execução
              permanece bloqueada.
            </label>
            <button disabled={ocupado || !!pendente || !conferencia.elegivelAtivacaoTecnica}>
              Registrar ativação técnica
            </button>
          </form>
          {!conferencia.elegivelAtivacaoTecnica && (
            <p>Concilie o legado e confira a proteção global antes de ativar.</p>
          )}
          {etapaMensagem === "ativar" && (
            <>
              {feedback}
              {retentativa}
            </>
          )}
        </section>
      )}
      {etapaMensagem === "ativar" && !conferencia && (
        <>
          {feedback}
          {retentativa}
        </>
      )}
    </>
  );
}
