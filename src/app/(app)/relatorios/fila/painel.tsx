"use client";
import { useEffect, useRef, useState } from "react";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import {
  exportarRelatorioSchema,
  type TipoRelatorio,
} from "@/modules/relatorios/domain/exportacao";
type Item = {
  id: string;
  tipo: TipoRelatorio;
  formato: "csv" | "pdf";
  inicio: string;
  fim: string;
  estado: string;
  criadoEm: string;
  expiraEm: string | null;
};
const tipos = { operacional: "Operacional", financeiro: "Financeiro", proprio: "Minha produção" };
const estados: Record<string, string> = {
  pendente: "Aguardando preparo",
  processando: "Em preparo",
  pronto: "Pronto para baixar",
  falhou: "Não foi possível preparar",
  expirado: "Arquivo expirado",
};
const dataLocal = (valor: string) =>
  `${valor.slice(8, 10)}/${valor.slice(5, 7)}/${valor.slice(0, 4)}`;
const api = "/api/relatorios/fila";
function chave() {
  const b = crypto.getRandomValues(new Uint8Array(16));
  b[6] = (b[6] & 15) | 64;
  b[8] = (b[8] & 63) | 128;
  const h = Array.from(b, (x) => x.toString(16).padStart(2, "0")).join("");
  return `${h.slice(0, 8)}-${h.slice(8, 12)}-${h.slice(12, 16)}-${h.slice(16, 20)}-${h.slice(20)}`;
}
export function PainelFila({
  inicial,
}: {
  inicial: {
    usuarioId: string;
    inicio: string;
    fim: string;
    fusoHorario: string;
    tipos: TipoRelatorio[];
  };
}) {
  const { notificar } = useNotificacoes();
  const [entrada, setEntrada] = useState({
    inicio: inicial.inicio,
    fim: inicial.fim,
    tipo: inicial.tipos[0],
    formato: "pdf" as "csv" | "pdf",
  });
  const [itens, setItens] = useState<Item[] | null>(null),
    [erro, setErro] = useState(""),
    [ocupado, setOcupado] = useState(false),
    [bloqueado, setBloqueado] = useState(false);
  const trava = useRef(false),
    pedido = useRef<{ assinatura: string; chave: string } | null>(null),
    controle = useRef<AbortController | null>(null);
  useEffect(() => () => controle.current?.abort(), []);
  async function executar(acao: "listar" | "solicitar" | "baixar", item?: Item) {
    if (trava.current || bloqueado) return;
    trava.current = true;
    setOcupado(true);
    setErro("");
    const abort = new AbortController();
    controle.current = abort;
    try {
      const sessao = await fetch("/api/sessao", { cache: "no-store", signal: abort.signal });
      if (!sessao.ok || (await sessao.json()).usuario?.id !== inicial.usuarioId) {
        setBloqueado(true);
        setItens(null);
        throw Error("Sua conta ou sessão mudou. Reabra Relatórios pela conta atual.");
      }
      let resposta: Response;
      if (acao === "listar")
        resposta = await fetch(
          `${api}?${new URLSearchParams({ expectedUserId: inicial.usuarioId })}`,
          { cache: "no-store", signal: abort.signal },
        );
      else {
        let comando: Record<string, unknown>;
        if (acao === "solicitar") {
          const dados = exportarRelatorioSchema.safeParse(entrada);
          if (!dados.success) throw Error("Confira tipo, formato e período de até 366 dias.");
          const assinatura = JSON.stringify(dados.data);
          if (pedido.current?.assinatura !== assinatura)
            pedido.current = { assinatura, chave: chave() };
          comando = {
            acao,
            ...dados.data,
            chave: pedido.current.chave,
            expectedUserId: inicial.usuarioId,
          };
        } else {
          if (!item || item.estado !== "pronto")
            throw Error("Atualize a lista para conferir a disponibilidade.");
          comando = { acao, id: item.id, expectedUserId: inicial.usuarioId };
        }
        const csrf = await fetch("/api/auth/csrf", { cache: "no-store", signal: abort.signal });
        if (!csrf.ok) throw Error("Não foi possível validar a sessão.");
        const { csrfToken } = await csrf.json();
        resposta = await fetch(api, {
          method: "POST",
          cache: "no-store",
          signal: abort.signal,
          headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
          body: JSON.stringify(comando),
        });
      }
      if (!resposta.ok) {
        if (resposta.status === 401 || resposta.status === 403) {
          setBloqueado(true);
          setItens(null);
        }
        throw Error(
          "Solicitação indisponível. Atualize a lista; se o acesso mudou, reabra Relatórios.",
        );
      }
      if (acao === "listar") {
        const dados = await resposta.json();
        if (!Array.isArray(dados.itens)) throw Error("Lista indisponível.");
        if (!abort.signal.aborted) setItens(dados.itens);
      } else if (acao === "solicitar") {
        const novo: Item = await resposta.json();
        if (!abort.signal.aborted) {
          setItens((atual) => [novo, ...(atual ?? []).filter((x) => x.id !== novo.id)]);
          pedido.current = null;
          notificar(
            "Solicitação registrada. Você pode sair desta página e voltar para acompanhar.",
          );
        }
      } else {
        const blob = await resposta.blob();
        if (abort.signal.aborted) return;
        const url = URL.createObjectURL(blob);
        const a = document.createElement("a");
        a.href = url;
        a.download = `relatorio-${item!.tipo}-${item!.inicio}-${item!.fim}.${item!.formato}`;
        document.body.appendChild(a);
        a.click();
        a.remove();
        setTimeout(() => URL.revokeObjectURL(url), 1000);
        notificar("Download solicitado. Confira o arquivo no seu dispositivo.");
      }
    } catch (e) {
      if (!abort.signal.aborted) setErro(e instanceof Error ? e.message : "Operação indisponível.");
    } finally {
      trava.current = false;
      if (!abort.signal.aborted) setOcupado(false);
    }
  }
  return (
    <section className="painel-precos painel-dashboard fila-relatorios" aria-busy={ocupado}>
      <form
        id="solicitar-relatorio-fila"
        onSubmit={(e) => {
          e.preventDefault();
          void executar("solicitar");
        }}
      >
        <fieldset disabled={ocupado || bloqueado}>
          <legend>Solicitar relatório</legend>
          <label htmlFor="fila-tipo">Relatório</label>
          <select
            id="fila-tipo"
            value={entrada.tipo}
            onChange={(e) => setEntrada({ ...entrada, tipo: e.target.value as TipoRelatorio })}
          >
            {inicial.tipos.map((t) => (
              <option key={t} value={t}>
                {tipos[t]}
              </option>
            ))}
          </select>
          <label htmlFor="fila-formato">Formato</label>
          <select
            id="fila-formato"
            value={entrada.formato}
            onChange={(e) => setEntrada({ ...entrada, formato: e.target.value as "csv" | "pdf" })}
          >
            <option value="pdf">PDF</option>
            <option value="csv">CSV</option>
          </select>
          <div className="periodo-dashboard">
            <label htmlFor="fila-inicio">
              De
              <input
                id="fila-inicio"
                type="date"
                required
                value={entrada.inicio}
                onChange={(e) => setEntrada({ ...entrada, inicio: e.target.value })}
              />
            </label>
            <label htmlFor="fila-fim">
              Até
              <input
                id="fila-fim"
                type="date"
                required
                value={entrada.fim}
                onChange={(e) => setEntrada({ ...entrada, fim: e.target.value })}
              />
            </label>
            <button className="primario-precos">Solicitar preparo</button>
          </div>
          <p className="ajuda-dashboard">
            Datas no fuso {inicial.fusoHorario}. Até 366 dias, 10 mil linhas e 2 MiB; PDF até 200
            páginas. Para períodos maiores, solicite por partes.
          </p>
        </fieldset>
      </form>
      <h2>Minhas solicitações</h2>
      <button
        type="button"
        className="primario-precos"
        disabled={ocupado || bloqueado}
        onClick={() => void executar("listar")}
      >
        {itens === null ? "Carregar solicitações" : "Atualizar andamento"}
      </button>
      {ocupado && <p role="status">Aguarde a conclusão da solicitação…</p>}
      {erro && <p role="alert">{erro}</p>}
      {itens?.length === 0 && (
        <p>Nenhuma solicitação disponível. Use o formulário acima para preparar um relatório.</p>
      )}
      <ul className="lista-fila-relatorios" aria-label="Relatórios solicitados">
        {itens?.map((item) => (
          <li key={item.id}>
            <div className="cabecalho-item-fila">
              <strong>
                {tipos[item.tipo]} · {item.formato.toUpperCase()}
              </strong>
              <span className={`estado-fila estado-fila--${item.estado}`}>
                {estados[item.estado] ?? "Indisponível"}
              </span>
            </div>
            <p>
              Período: {dataLocal(item.inicio)} a {dataLocal(item.fim)}
            </p>
            <p>
              Solicitado em{" "}
              {new Date(item.criadoEm).toLocaleString("pt-BR", { timeZone: inicial.fusoHorario })} (
              {inicial.fusoHorario})
            </p>
            {item.expiraEm && (
              <p>
                {item.estado === "pronto"
                  ? "Download disponível até"
                  : item.estado === "expirado"
                    ? "Prazo encerrado em"
                    : "Prazo da solicitação até"}{" "}
                {new Date(item.expiraEm).toLocaleString("pt-BR", { timeZone: inicial.fusoHorario })}{" "}
                ({inicial.fusoHorario})
              </p>
            )}
            {(item.estado === "pendente" || item.estado === "processando") && (
              <p>
                O arquivo ainda não está disponível. Use “Atualizar andamento” para conferir
                novamente.
              </p>
            )}
            {item.estado === "pronto" && (
              <button
                type="button"
                disabled={ocupado || bloqueado}
                onClick={() => void executar("baixar", item)}
              >
                Baixar {item.formato.toUpperCase()}
              </button>
            )}
            {item.estado === "falhou" && (
              <p>
                Confira os filtros e seu acesso.{" "}
                <a href="#solicitar-relatorio-fila">Faça uma nova solicitação</a>.
              </p>
            )}
            {item.estado === "expirado" && (
              <p>
                O prazo deste arquivo terminou.{" "}
                <a href="#solicitar-relatorio-fila">Solicite um novo relatório</a>.
              </p>
            )}
          </li>
        ))}
      </ul>
    </section>
  );
}
