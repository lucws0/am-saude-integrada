"use client";
import { useEffect, useRef, useState } from "react";
import { Botao } from "@/shared/ui/componentes";
import { mutacaoJson } from "@/shared/http/cliente";
import { criarChaveUuid, RevisaoVisivel } from "./seguranca-cliente";
type Recurso = "registroPsicologico" | "fisioterapia";
type Conferencia = { versao: number; fontesHash: string; quantidade: number };
type Pedido = {
  id: string;
  versao: number;
  estado: string;
  tipo: string;
  pacienteNome: string;
  pacienteId: string;
};
type Registro = { id: string; revisao: number; texto: string };
type Lista = {
  pedidos: Pedido[];
  hasMore: boolean;
  aprovacoes: {
    id: string;
    solicitacaoId: string;
    solicitacaoVersao: number;
    acao: "aprovar" | "revogar";
  }[];
  parcelas: {
    id: string;
    solicitacaoId: string;
    solicitacaoVersao: number;
    recurso: Recurso;
    baixada: boolean;
    quantidadeFontes: number;
  }[];
};
const api = "/api/privacidade/clinica";
export function PainelClinico({ usuarioId, recursos }: { usuarioId: string; recursos: Recurso[] }) {
  const [lista, setLista] = useState<Lista | null>(null);
  const [registros, setRegistros] = useState<Registro[]>([]);
  const [oculto, setOculto] = useState(false);
  const [pedido, setPedido] = useState("");
  const [recurso, setRecurso] = useState<Recurso>(recursos[0]);
  const [conferencia, setConferencia] = useState<Conferencia | null>(null);
  const [politica, setPolitica] = useState("");
  const [confirmado, setConfirmado] = useState(false);
  const [aprovacao, setAprovacao] = useState<string | null>(null);
  const [parcela, setParcela] = useState<string | null>(null);
  const [baixadaId, setBaixadaId] = useState<string | null>(null);
  const [confirmarEntrega, setConfirmarEntrega] = useState(false);
  const [mensagem, setMensagem] = useState("");
  const [erro, setErro] = useState("");
  const [ocupado, setOcupado] = useState(false);
  const trava = useRef(false);
  const revisao = useRef(new RevisaoVisivel());
  useEffect(() => {
    const esconder = () => {
      if (document.hidden) {
        revisao.current.ocultar();
        setOculto(true);
        setConfirmado(false);
        setConfirmarEntrega(false);
      }
    };
    document.addEventListener("visibilitychange", esconder);
    return () => document.removeEventListener("visibilitychange", esconder);
  }, []);
  function limpar() {
    setConferencia(null);
    setRegistros([]);
    setOculto(true);
    setConfirmado(false);
    setAprovacao(null);
    setParcela(null);
    setBaixadaId(null);
    setConfirmarEntrega(false);
    setPolitica("");
    setErro("");
    setMensagem("");
  }
  async function executar(
    acao: "listar" | "conferir" | "aprovar" | "gerar" | "baixar" | "entregar" | "revogar",
  ) {
    if (trava.current) return;
    trava.current = true;
    const geracao = revisao.current.iniciar();
    setOcupado(true);
    setErro("");
    setMensagem("");
    try {
      const sessao = await fetch("/api/sessao", { cache: "no-store" });
      if (!sessao.ok || (await sessao.json()).usuario?.id !== usuarioId) {
        limpar();
        setLista(null);
        setPedido("");
        throw new Error("Entre novamente na conta correta.");
      }
      const base = { usuarioEsperadoId: usuarioId, solicitacaoId: pedido.trim(), recurso };
      if (acao === "listar") {
        limpar();
        setPedido("");
        setLista(null);
        const r = await fetch(
          `${api}?${new URLSearchParams({ acao: "listar", usuarioEsperadoId: usuarioId, recurso })}`,
          { cache: "no-store" },
        );
        if (!r.ok) throw new Error("Não foi possível carregar seus pedidos.");
        setLista(await r.json());
        return;
      }
      if (acao === "conferir") {
        limpar();
        setOculto(true);
        const selecionado = lista?.pedidos.find((p) => p.id === pedido);
        if (!selecionado) throw new Error("Selecione um pedido da lista atualizada.");
        const c = await mutacaoJson<{
          fontesHash: string;
          registros: Registro[];
          aprovacao: { id: string; acao: string } | null;
        }>(api, "POST", { ...base, operacao: acao, versao: selecionado.versao });
        if (!revisao.current.aceita(geracao, document.hidden)) {
          setOculto(true);
          return;
        }
        setOculto(false);
        setConferencia({
          versao: selecionado.versao,
          fontesHash: c.fontesHash,
          quantidade: c.registros.length,
        });
        setRegistros(c.registros);
        if (c.aprovacao?.acao === "aprovar") setAprovacao(c.aprovacao.id);
        return;
      }
      if (!conferencia) throw new Error("Confira as fontes novamente.");
      if (acao === "aprovar") {
        if (!confirmado || !politica.trim())
          throw new Error("Confirme sua parcela e informe a política.");
        const r = await mutacaoJson<{ id: string }>(api, "POST", {
          ...base,
          operacao: acao,
          versao: conferencia.versao,
          chave: criarChaveUuid(),
          confirmarParcelaPropria: true,
          fontesHash: conferencia.fontesHash,
          politicaReferencia: politica.trim(),
        });
        setAprovacao(r.id);
        setMensagem("Aprovação registrada. A geração da parcela é uma ação separada.");
      } else if (acao === "gerar" && aprovacao) {
        const r = await mutacaoJson<{ id: string }>(api, "POST", {
          ...base,
          operacao: acao,
          versao: conferencia.versao,
        });
        setParcela(r.id);
        setMensagem("Parcela preparada para uma única baixa.");
      } else if (acao === "revogar" && aprovacao) {
        await mutacaoJson(api, "POST", {
          ...base,
          operacao: acao,
          versao: conferencia.versao,
          chave: criarChaveUuid(),
          aprovacaoId: aprovacao,
          confirmarParcelaPropria: true,
        });
        limpar();
        setMensagem("Aprovação revogada. Arquivos já baixados não podem ser recolhidos.");
      } else if (acao === "baixar" && parcela) {
        const id = parcela;
        setParcela(null);
        const csrf = await fetch("/api/auth/csrf", { cache: "no-store" });
        if (!csrf.ok) throw new Error("Renove a sessão e confira novamente.");
        const { csrfToken } = await csrf.json();
        const r = await fetch(api, {
          method: "POST",
          cache: "no-store",
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify({
            ...base,
            operacao: acao,
            parcelaId: id,
            versao: conferencia.versao,
            confirmarParcelaPropria: true,
          }),
        });
        if (!r.ok)
          throw new Error("Baixa indisponível. Confira novamente antes de gerar outra parcela.");
        const url = URL.createObjectURL(await r.blob());
        const a = document.createElement("a");
        a.href = url;
        a.download = "parcela-clinica.json";
        a.click();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        setBaixadaId(id);
        setMensagem(
          "Baixa concluída. Confira o arquivo no dispositivo; registre a entrega somente após realizá-la pelo procedimento privado.",
        );
      } else if (acao === "entregar" && baixadaId && conferencia) {
        if (!confirmarEntrega) throw new Error("Confirme que a entrega foi realizada ao titular.");
        await mutacaoJson(api, "POST", {
          ...base,
          operacao: acao,
          parcelaId: baixadaId,
          versao: conferencia.versao,
          confirmarEntregaTitular: true,
        });
        setBaixadaId(null);
        setConfirmarEntrega(false);
        setMensagem("Entrega autorizada registrada. O sistema não enviou mensagem ao titular.");
      }
    } catch (e) {
      setErro(e instanceof Error ? e.message : "Operação indisponível.");
    } finally {
      trava.current = false;
      setOcupado(false);
    }
  }
  return (
    <section className="pv-painel" aria-label="Decisão do profissional autor" aria-busy={ocupado}>
      <p role="status">{ocupado ? "Aguarde a conclusão da operação…" : mensagem}</p>
      {erro && <p role="alert">{erro}</p>}
      <fieldset className="clinica-etapa" disabled={ocupado}>
        <legend>1. Selecionar pedido e conferir fontes</legend>
        <p>
          Selecione o pedido e a área clínica. A conferência mostra somente os registros próprios
          disponíveis para sua revisão. Nenhuma cópia é gerada nesta etapa.
        </p>
        <Botao type="button" onClick={() => executar("listar")}>
          Carregar pedidos próprios
        </Botao>
        {lista && !lista.pedidos.length && <p>Nenhum pedido disponível para este recurso.</p>}
        {lista?.hasMore && (
          <p role="status">
            A consulta está limitada aos primeiros 100 pedidos ou parcelas. Existem outros
            resultados ainda não exibidos.
          </p>
        )}
        <label>
          Pedido
          <select
            value={pedido}
            onChange={(e) => {
              limpar();
              setPedido(e.target.value);
            }}
          >
            <option value="">Selecione um pedido</option>
            {lista?.pedidos.map((p) => (
              <option key={p.id} value={p.id}>
                {p.pacienteNome} · {p.tipo} · {p.estado.replaceAll("_", " ")} · versão {p.versao}
              </option>
            ))}
          </select>
        </label>
        <label>
          Recurso
          <select
            value={recurso}
            onChange={(e) => {
              limpar();
              setRecurso(e.target.value as Recurso);
              setLista(null);
              setPedido("");
            }}
          >
            {recursos.map((r) => (
              <option key={r} value={r}>
                {r === "registroPsicologico"
                  ? "Registros de psicologia"
                  : "Registros de fisioterapia"}
              </option>
            ))}
          </select>
        </label>
        <Botao type="button" disabled={!pedido.trim()} onClick={() => executar("conferir")}>
          Conferir fontes próprias
        </Botao>
      </fieldset>
      {oculto && pedido && (
        <Botao type="button" disabled={ocupado} onClick={() => executar("conferir")}>
          Revalidar acesso e exibir fontes
        </Botao>
      )}
      {!oculto && conferencia && (
        <fieldset className="clinica-etapa" disabled={ocupado}>
          <legend>2. Conferir registros e aprovar explicitamente</legend>
          <div className="clinica-escopo" id="escopo-exportacao-clinica">
            <strong>O que será considerado nesta parcela</strong>
            <p>
              Somente os {conferencia.quantidade} registros próprios exibidos abaixo, conforme a
              versão {conferencia.versao} do pedido. Notas privadas de sessão e registros de outros
              profissionais ficam fora da exportação.
            </p>
            <p>
              A aprovação autoriza apenas sua parcela. A geração, a baixa e o registro da entrega
              são decisões separadas.
            </p>
          </div>
          {registros.map((r, i) => (
            <article className="clinica-registro" key={r.id}>
              <h3>
                Registro {i + 1} · revisão {r.revisao}
              </h3>
              <pre>{formatarRegistro(r.texto)}</pre>
            </article>
          ))}
          {aprovacao && (
            <p>
              Aprovação anterior encontrada para este pedido. Revalidação definitiva ocorre no
              servidor em cada ação.
            </p>
          )}
          <p>
            {conferencia.quantidade} fonte(s) própria(s) · versão {conferencia.versao} do pedido.
          </p>
          <label>
            Referência da política aplicada
            <input
              maxLength={160}
              value={politica}
              disabled={!!aprovacao}
              onChange={(e) => setPolitica(e.target.value)}
            />
          </label>
          <small>Informe a referência interna, sem conteúdo clínico ou dados pessoais.</small>
          <label className="pv-confirmacao">
            <input
              type="checkbox"
              aria-describedby="escopo-exportacao-clinica"
              checked={confirmado}
              disabled={!!aprovacao}
              onChange={(e) => setConfirmado(e.target.checked)}
            />
            Confirmo a conferência das minhas fontes e aprovo somente minha parcela conforme a
            política indicada.
          </label>
          <Botao
            type="button"
            disabled={!!aprovacao || !confirmado || !politica.trim()}
            onClick={() => executar("aprovar")}
          >
            Registrar aprovação
          </Botao>
        </fieldset>
      )}
      {!oculto && aprovacao && (
        <fieldset className="clinica-etapa" disabled={ocupado}>
          <legend>3. Preparar e baixar</legend>
          <p>
            A baixa é única. Uma falha de conexão pode consumir a parcela sem salvar o arquivo. A
            revogação impede novas baixas, mas não remove arquivos já obtidos. A baixa não comprova
            entrega ao titular: após realizá-la pelo procedimento privado, registre-a abaixo.
          </p>
          <Botao type="button" disabled={!!parcela} onClick={() => executar("gerar")}>
            Gerar nova parcela
          </Botao>{" "}
          <Botao type="button" disabled={!parcela} onClick={() => executar("baixar")}>
            Baixar uma vez
          </Botao>
          {baixadaId && (
            <>
              <label className="pv-confirmacao">
                <input
                  type="checkbox"
                  checked={confirmarEntrega}
                  onChange={(e) => setConfirmarEntrega(e.target.checked)}
                />
                Confirmo que a parcela foi entregue ao titular por procedimento privado aprovado.
              </label>
              <Botao
                type="button"
                disabled={!confirmarEntrega}
                onClick={() => executar("entregar")}
              >
                Registrar entrega ao titular
              </Botao>
            </>
          )}
          <hr />
          <Botao type="button" onClick={() => executar("revogar")}>
            Revogar aprovação
          </Botao>
        </fieldset>
      )}
    </section>
  );
}

export function formatarRegistro(texto: string): string {
  try {
    return JSON.stringify(JSON.parse(texto), null, 2);
  } catch {
    return texto;
  }
}
