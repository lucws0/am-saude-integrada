"use client";
import Link from "next/link";
import { useEffect, useRef, useState } from "react";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import {
  exportarRelatorioSchema,
  type TipoRelatorio,
} from "@/modules/relatorios/domain/exportacao";
const nomes = {
  operacional: "Operacional da clínica",
  financeiro: "Financeiro da clínica",
  proprio: "Minha produção profissional",
};
export function PainelRelatorios({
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
    formato: "csv" as "csv" | "pdf",
  });
  const [gerando, setGerando] = useState(false);
  const [erro, setErro] = useState("");
  const erroRef = useRef<HTMLDivElement>(null);
  useEffect(() => {
    if (erro) erroRef.current?.focus();
  }, [erro]);
  const [sucesso, setSucesso] = useState("");
  const [bloqueado, setBloqueado] = useState(false);
  const controle = useRef<AbortController | null>(null);
  useEffect(() => () => controle.current?.abort(), []);
  async function baixar() {
    setErro("");
    setSucesso("");
    const validacao = exportarRelatorioSchema.safeParse(entrada);
    if (!validacao.success) {
      setErro("Confira o tipo e as datas inclusivas: período ordenado de até 366 dias.");
      return;
    }
    controle.current?.abort();
    const requisicao = new AbortController();
    controle.current = requisicao;
    setGerando(true);
    try {
      const csrf = await fetch("/api/auth/csrf", { cache: "no-store", credentials: "same-origin" });
      if (!csrf.ok) throw new Error("CSRF indisponível");
      const { csrfToken } = await csrf.json();
      const r = await fetch("/api/relatorios/exportar", {
        method: "POST",
        headers: { "Content-Type": "application/json", "X-CSRF-Token": csrfToken },
        body: JSON.stringify({ ...validacao.data, expectedUserId: inicial.usuarioId }),
        signal: requisicao.signal,
        cache: "no-store",
        credentials: "same-origin",
      });
      if (requisicao.signal.aborted) return;
      if (!r.ok) {
        if (r.status === 401 || r.status === 403) {
          setBloqueado(true);
          setSucesso("");
          setErro(
            "Sua sessão ou conta mudou, ou o acesso foi revogado. Reabra Relatórios pela conta atual.",
          );
        } else
          setErro(
            r.status === 413
              ? "O relatório excedeu o limite. Reduza o período."
              : r.status === 422
                ? "Há caracteres incompatíveis com PDF. Escolha CSV para preservar o texto."
                : r.status === 400
                  ? "Confira as datas e o tipo do relatório."
                  : "Não foi possível gerar e auditar o relatório. Nenhum arquivo está disponível nesta tentativa.",
          );
        return;
      }
      const blob = await r.blob();
      if (requisicao.signal.aborted) return;
      const url = URL.createObjectURL(blob);
      try {
        const link = document.createElement("a");
        link.href = url;
        link.download = `relatorio-${validacao.data.tipo}-${validacao.data.inicio}-${validacao.data.fim}.${validacao.data.formato ?? "csv"}`;
        document.body.appendChild(link);
        link.click();
        link.remove();
      } finally {
        setTimeout(() => URL.revokeObjectURL(url), 1000);
      }
      notificar("Relatório gerado e download solicitado.");
      setSucesso(
        "A auditoria confirma a geração; confira a conclusão do download no seu navegador.",
      );
    } catch {
      if (!requisicao.signal.aborted)
        setErro(
          "Não foi possível concluir a solicitação. Confira a conexão. Uma nova tentativa será uma nova geração auditada.",
        );
    } finally {
      if (!requisicao.signal.aborted) setGerando(false);
    }
  }
  return (
    <div className="painel-precos painel-dashboard">
      <form
        className="filtro-dashboard filtro-relatorios"
        onSubmit={(e) => {
          e.preventDefault();
          if (!gerando && !bloqueado) void baixar();
        }}
      >
        <fieldset disabled={gerando || bloqueado} aria-describedby="ajuda-csv">
          <legend>Preparar relatório</legend>
          <label htmlFor="formato-relatorio">Formato</label>
          <select
            id="formato-relatorio"
            value={entrada.formato}
            onChange={(e) => setEntrada({ ...entrada, formato: e.target.value as "csv" | "pdf" })}
          >
            <option value="csv">CSV — planilha</option>
            <option value="pdf">PDF — leitura e impressão</option>
          </select>
          <label htmlFor="tipo-relatorio">Relatório</label>
          <select
            id="tipo-relatorio"
            value={entrada.tipo}
            onChange={(e) => setEntrada({ ...entrada, tipo: e.target.value as TipoRelatorio })}
          >
            {inicial.tipos.map((tipo) => (
              <option key={tipo} value={tipo}>
                {nomes[tipo]}
              </option>
            ))}
          </select>
          <div className="periodo-dashboard">
            <div>
              <label htmlFor="inicio-relatorio">De</label>
              <input
                id="inicio-relatorio"
                type="date"
                min="1900-01-01"
                max="9998-12-31"
                required
                value={entrada.inicio}
                onChange={(e) => setEntrada({ ...entrada, inicio: e.target.value })}
              />
            </div>
            <div>
              <label htmlFor="fim-relatorio">Até</label>
              <input
                id="fim-relatorio"
                type="date"
                min="1900-01-01"
                max="9998-12-31"
                required
                value={entrada.fim}
                onChange={(e) => setEntrada({ ...entrada, fim: e.target.value })}
              />
            </div>
            <button className="primario-precos">
              {gerando ? "Gerando e auditando…" : `Gerar e baixar ${entrada.formato.toUpperCase()}`}
            </button>
          </div>
        </fieldset>
      </form>
      <p id="ajuda-csv" className="ajuda-dashboard">
        Datas inclusivas no fuso {inicial.fusoHorario}. Até 366 dias, 10.000 linhas e 2 MiB; PDF
        limitado também a 200 páginas. Exportação síncrona, sem arquivo hospedado ou link durável.
        No PDF, valores monetários são apresentados em reais. No CSV, são textos de centavos exatos;
        textos potencialmente interpretados como fórmulas são neutralizados.
      </p>
      <p className="ajuda-dashboard">
        Os critérios são os mesmos dos indicadores: pacientes ativos exigem cadastro ativo, vínculo
        vigente e comparecimento nos últimos 90 dias; ocupação usa a disponibilidade atual, sem
        reconstrução histórica. Faturamento e recebimentos são movimentos distintos por suas
        próprias datas.
      </p>
      {gerando && (
        <p className="estado-relatorios" role="status">
          Consultando dados autorizados e registrando a geração…
        </p>
      )}
      {erro && (
        <div className="erro-dashboard" role="alert" ref={erroRef} tabIndex={-1}>
          <p>{erro}</p>
          {bloqueado && <Link href="/acesso">Reabrir pela conta atual</Link>}
        </div>
      )}
      {sucesso && (
        <p className="sucesso-relatorios" role="status">
          {sucesso}
        </p>
      )}
    </div>
  );
}
