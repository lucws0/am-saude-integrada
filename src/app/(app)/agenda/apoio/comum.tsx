"use client";
import { useEffect, useState } from "react";
import { motivosBloqueio } from "@/modules/agenda/domain/apoio";
import { Botao } from "@/shared/ui/componentes";
import type { HistoricoApoio } from "@/modules/agenda/application/historico-apoio";
export type Opcoes = { itens: { id: string; nome: string }[]; depois: string | null };
export async function ler<T>(url: string, signal?: AbortSignal): Promise<T> {
  const r = await fetch(url, { cache: "no-store", signal });
  const d = await r.json();
  if (!r.ok) throw new Error(d.erro ?? "Não foi possível carregar a lista.");
  return d as T;
}
export function useLeitura<T>(url: string, revisao: number) {
  const chave = `${url}:${revisao}`;
  const [resultado, setResultado] = useState<{ chave: string; dados?: T; erro?: string } | null>(
    null,
  );
  useEffect(() => {
    const c = new AbortController();
    void ler<T>(url, c.signal)
      .then((dados) => {
        if (!c.signal.aborted) setResultado({ chave, dados });
      })
      .catch((e) => {
        if (!c.signal.aborted)
          setResultado({ chave, erro: e instanceof Error ? e.message : "Consulta indisponível." });
      });
    return () => c.abort();
  }, [url, chave]);
  return resultado?.chave === chave ? resultado : null;
}
export const dias = ["Dom", "Seg", "Ter", "Qua", "Qui", "Sex", "Sáb"];
export const hora = (m: number) =>
  `${String(Math.floor(m / 60) % 24).padStart(2, "0")}:${String(m % 60).padStart(2, "0")}`;
export const minutos = (s: string) => {
  const [h, m] = s.split(":").map(Number);
  return h * 60 + m;
};
export const statusEspera: Record<string, string> = {
  aguardando: "Aguardando",
  contatado: "Contatado",
  convertido: "Convertido",
  cancelado: "Cancelado",
};
export const prioridade = (n: number) => ["", "Baixa", "Normal", "Alta"][n];
export type PreferenciasForm = { dias: number[]; inicio: string; fim: string; ate: string };
export function Preferencias({
  valor,
  alterar,
  prefixo,
}: {
  valor: PreferenciasForm;
  alterar: (v: PreferenciasForm) => void;
  prefixo: string;
}) {
  return (
    <fieldset className="preferencias-apoio">
      <legend>Preferências no fuso da clínica</legend>
      <div className="dias-preferencia">
        {dias.map((nome, i) => (
          <label key={i}>
            <input
              type="checkbox"
              checked={valor.dias.includes(i)}
              onChange={(e) =>
                alterar({
                  ...valor,
                  dias: e.target.checked
                    ? [...valor.dias, i].sort()
                    : valor.dias.filter((d) => d !== i),
                })
              }
            />
            {nome}
          </label>
        ))}
      </div>
      <div className="grade-agendamento">
        <div className="campo-paciente">
          <label htmlFor={`${prefixo}-inicio`}>A partir de *</label>
          <input
            id={`${prefixo}-inicio`}
            type="time"
            required
            value={valor.inicio}
            onChange={(e) => alterar({ ...valor, inicio: e.target.value })}
          />
        </div>
        <div className="campo-paciente">
          <label htmlFor={`${prefixo}-fim`}>Até o horário *</label>
          <input
            id={`${prefixo}-fim`}
            type="time"
            required
            value={valor.fim}
            onChange={(e) => alterar({ ...valor, fim: e.target.value })}
          />
        </div>
        <div className="campo-paciente">
          <label htmlFor={`${prefixo}-ate`}>Data limite da espera</label>
          <input
            id={`${prefixo}-ate`}
            type="date"
            value={valor.ate}
            onChange={(e) => alterar({ ...valor, ate: e.target.value })}
          />
        </div>
      </div>
      <p className="ajuda-agendamento">
        Selecione pelo menos um dia. A sessão inteira deve caber nesta janela; 00:00 no fim
        significa meia-noite.
      </p>
    </fieldset>
  );
}
export const preferenciasDados = (f: PreferenciasForm) => ({
  diasSemana: f.dias,
  inicioMin: minutos(f.inicio),
  fimMin: f.fim === "00:00" ? 1440 : minutos(f.fim),
  ...(f.ate ? { ate: f.ate } : {}),
});
export function Historico({
  recurso,
  id,
  fuso,
}: {
  recurso: "bloqueio" | "espera";
  id: string;
  fuso: string;
}) {
  const [antes, setAntes] = useState<number | null>(null);
  const [rev, setRev] = useState(0);
  const r = useLeitura<HistoricoApoio>(
    `/api/agenda/apoio?tipo=historico&recurso=${recurso}&id=${id}${antes ? `&antesVersao=${antes}` : ""}`,
    rev,
  );
  if (!r) return <p role="status">Carregando histórico…</p>;
  if (r.erro)
    return (
      <>
        <p role="alert">{r.erro}</p>
        <Botao onClick={() => setRev((n) => n + 1)}>Tentar novamente</Botao>
      </>
    );
  return (
    <>
      <ol className="historico-apoio">
        {r.dados?.itens.map((e) => (
          <li key={e.id}>
            <strong>
              Versão {e.versao} ·{" "}
              {e.acao === "criar"
                ? "Criação"
                : e.acao === "liberar"
                  ? "Liberação"
                  : e.acao === "converter"
                    ? "Conversão em sessão"
                    : "Alteração"}
            </strong>
            <span>{new Date(e.ocorridoEm).toLocaleString("pt-BR", { timeZone: fuso })}</span>
            {e.depois.ativo !== undefined && (
              <span>Situação: {e.depois.ativo ? "Bloqueado" : "Liberado"}</span>
            )}
            {e.depois.motivo && (
              <span>
                Motivo:{" "}
                {motivosBloqueio[e.depois.motivo as keyof typeof motivosBloqueio] ?? "Compromisso"}
              </span>
            )}
            {e.depois.status && (
              <span>
                Status: {statusEspera[e.antes?.status ?? ""] ?? "Novo"} →{" "}
                {statusEspera[e.depois.status]}
              </span>
            )}
            {e.depois.prioridade && (
              <span>
                Prioridade: {e.antes?.prioridade ? `${prioridade(e.antes.prioridade)} → ` : ""}
                {prioridade(e.depois.prioridade)}
              </span>
            )}
            {e.antes?.preferencias &&
              JSON.stringify(e.antes.preferencias) !== JSON.stringify(e.depois.preferencias) && (
                <span>Preferências de horário atualizadas</span>
              )}
            {e.motivo && <p>{e.motivo}</p>}
          </li>
        ))}
      </ol>
      {r.dados?.antesVersao && (
        <Botao aparencia="secundario" onClick={() => setAntes(r.dados!.antesVersao)}>
          Eventos anteriores
        </Botao>
      )}
      {antes && (
        <Botao aparencia="discreto" onClick={() => setAntes(null)}>
          Mais recentes
        </Botao>
      )}
    </>
  );
}
