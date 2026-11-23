"use client";
import { useRef, useState, useSyncExternalStore, type FormEvent } from "react";
import { Botao, Dialogo, Selo } from "@/shared/ui/componentes";
import { mutacaoJson } from "@/shared/http/cliente";
import type { ListaBloqueios } from "@/modules/agenda/application/bloqueios";
import type { ResultadoApoio } from "@/modules/agenda/application/apoio-comum";
import { dataCivil } from "@/modules/pacientes/domain/datas";
import { motivosBloqueio } from "@/modules/agenda/domain/apoio";
import { somarDias } from "@/modules/agenda/domain/calendario";
import { Historico, ler, useLeitura, type Opcoes } from "./comum";
const semMudancas = () => () => {};
export function Bloqueios({
  hoje,
  fuso,
  proprioProfissional,
  profissionalId,
  profissionais,
  salas,
  aoConcluir,
}: {
  hoje: string;
  fuso: string;
  proprioProfissional: boolean;
  profissionalId: string | null;
  profissionais: Opcoes;
  salas: Opcoes;
  aoConcluir: (s: string) => void;
}) {
  const pronto = useSyncExternalStore(
    semMudancas,
    () => true,
    () => false,
  );
  const [profs, setProfs] = useState(profissionais),
    [rooms, setRooms] = useState(salas),
    [form, setForm] = useState({
      profissional: profissionalId ?? "",
      sala: "",
      inicio: "",
      fim: "",
      motivo: "ausencia",
    }),
    [ocupado, setOcupado] = useState(false),
    [erro, setErro] = useState(""),
    [revisao, setRevisao] = useState(0);
  const [periodo, setPeriodo] = useState({ inicio: hoje, fim: somarDias(hoje, 7) }),
    [consulta, setConsulta] = useState(periodo),
    [cursor, setCursor] = useState("");
  const [selecao, setSelecao] = useState<{
      item: ListaBloqueios["itens"][number];
      historico: boolean;
    } | null>(null),
    [motivo, setMotivo] = useState("");
  const chave = useRef<string | null>(null),
    chaveLiberacao = useRef<string | null>(null),
    alerta = useRef<HTMLParagraphElement>(null),
    alertaModal = useRef<HTMLParagraphElement>(null);
  const r = useLeitura<ListaBloqueios>(
    `/api/agenda/apoio?tipo=bloqueios&inicio=${consulta.inicio}&fim=${consulta.fim}${cursor ? `&depois=${cursor}` : ""}`,
    revisao,
  );
  function falhar(e: unknown) {
    setErro(e instanceof Error ? e.message : "Não foi possível concluir.");
    setTimeout(() => (alertaModal.current ?? alerta.current)?.focus(), 0);
  }
  function atualizar() {
    setCursor("");
    setRevisao((n) => n + 1);
  }
  async function criar(e: FormEvent) {
    e.preventDefault();
    if (ocupado) return;
    setOcupado(true);
    setErro("");
    try {
      chave.current ??= crypto.randomUUID();
      await mutacaoJson<ResultadoApoio>("/api/agenda/apoio", "POST", {
        acao: "criar_bloqueio",
        dados: {
          chavePedido: chave.current,
          ...(form.profissional ? { profissionalId: form.profissional } : {}),
          ...(form.sala ? { salaId: form.sala } : {}),
          inicio: new Date(form.inicio).toISOString(),
          fim: new Date(form.fim).toISOString(),
          motivo: form.motivo,
        },
      });
      chave.current = null;
      const faixa = {
        inicio: dataCivil(new Date(form.inicio), fuso),
        fim: dataCivil(new Date(form.fim), fuso),
      };
      setPeriodo(faixa);
      setConsulta(faixa);
      setForm((f) => ({ ...f, inicio: "", fim: "" }));
      atualizar();
      aoConcluir("Bloqueio criado. Os horários estão protegidos contra novos agendamentos.");
    } catch (e) {
      falhar(e);
    } finally {
      setOcupado(false);
    }
  }
  return (
    <section aria-labelledby="titulo-bloqueios">
      <h2 id="titulo-bloqueios">Bloqueios de horários</h2>
      <p>
        Escolha profissional, sala ou ambos. Um conflito impede o bloqueio e mantém os atendimentos
        existentes.
      </p>
      {erro && (
        <p ref={alerta} tabIndex={-1} role="alert" className="erro-agendamento">
          {erro}
        </p>
      )}
      <form
        onSubmit={criar}
        onChange={() => {
          chave.current = null;
        }}
        aria-busy={ocupado}
      >
        <fieldset disabled={ocupado || !pronto} className="painel-paciente">
          <legend>Novo bloqueio</legend>
          <div className="grade-agendamento">
            <div className="campo-paciente">
              <label htmlFor="bloq-prof">Profissional do bloqueio</label>
              <select
                id="bloq-prof"
                disabled={proprioProfissional}
                value={form.profissional}
                onChange={(e) => setForm((f) => ({ ...f, profissional: e.target.value }))}
              >
                <option value="">Somente sala</option>
                {profs.itens.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </select>
              {profs.depois && (
                <Botao
                  aparencia="discreto"
                  onClick={async () => {
                    setOcupado(true);
                    try {
                      const p = await ler<Opcoes>(
                        `/api/agenda/apoio?tipo=profissionais&depois=${profs.depois}`,
                      );
                      setProfs((s) => ({ ...p, itens: [...s.itens, ...p.itens] }));
                    } catch (e) {
                      falhar(e);
                    } finally {
                      setOcupado(false);
                    }
                  }}
                >
                  Mais profissionais
                </Botao>
              )}
            </div>
            <div className="campo-paciente">
              <label htmlFor="bloq-sala">Sala do bloqueio</label>
              <select
                id="bloq-sala"
                value={form.sala}
                onChange={(e) => setForm((f) => ({ ...f, sala: e.target.value }))}
              >
                <option value="">Sem sala</option>
                {rooms.itens.map((p) => (
                  <option key={p.id} value={p.id}>
                    {p.nome}
                  </option>
                ))}
              </select>
              {rooms.depois && (
                <Botao
                  aparencia="discreto"
                  onClick={async () => {
                    setOcupado(true);
                    try {
                      const p = await mutacaoJson<Opcoes>("/api/agenda/sessoes/opcoes", "POST", {
                        tipo: "sala",
                        depois: rooms.depois,
                      });
                      setRooms((s) => ({ ...p, itens: [...s.itens, ...p.itens] }));
                    } catch (e) {
                      falhar(e);
                    } finally {
                      setOcupado(false);
                    }
                  }}
                >
                  Mais salas
                </Botao>
              )}
            </div>
            <div className="campo-paciente">
              <label htmlFor="bloq-inicio">Início do bloqueio *</label>
              <input
                id="bloq-inicio"
                type="datetime-local"
                required
                value={form.inicio}
                onChange={(e) => setForm((f) => ({ ...f, inicio: e.target.value }))}
              />
            </div>
            <div className="campo-paciente">
              <label htmlFor="bloq-fim">Fim do bloqueio *</label>
              <input
                id="bloq-fim"
                type="datetime-local"
                required
                value={form.fim}
                onChange={(e) => setForm((f) => ({ ...f, fim: e.target.value }))}
              />
            </div>
            <div className="campo-paciente">
              <label htmlFor="bloq-motivo">Motivo do bloqueio *</label>
              <select
                id="bloq-motivo"
                value={form.motivo}
                onChange={(e) => setForm((f) => ({ ...f, motivo: e.target.value }))}
              >
                {Object.entries(motivosBloqueio).map(([v, n]) => (
                  <option key={v} value={v}>
                    {n}
                  </option>
                ))}
              </select>
            </div>
          </div>
          <p className="ajuda-agendamento">
            Preencha os horários do dispositivo (
            {pronto ? Intl.DateTimeFormat().resolvedOptions().timeZone : "carregando"}). A listagem
            usa o fuso {fuso}. Limite de 31 dias por bloqueio.
          </p>
          <Botao type="submit">{ocupado ? "Salvando…" : "Criar bloqueio"}</Botao>
        </fieldset>
      </form>
      <form
        className="filtros-apoio"
        onSubmit={(e) => {
          e.preventDefault();
          setConsulta({ ...periodo });
          atualizar();
        }}
      >
        <div className="campo-paciente">
          <label htmlFor="bloq-data-inicio">Listar bloqueios desde</label>
          <input
            id="bloq-data-inicio"
            type="date"
            required
            value={periodo.inicio}
            onChange={(e) => setPeriodo((p) => ({ ...p, inicio: e.target.value }))}
          />
        </div>
        <div className="campo-paciente">
          <label htmlFor="bloq-data-fim">Listar bloqueios até</label>
          <input
            id="bloq-data-fim"
            type="date"
            required
            value={periodo.fim}
            onChange={(e) => setPeriodo((p) => ({ ...p, fim: e.target.value }))}
          />
        </div>
        <Botao type="submit" aparencia="secundario">
          Consultar bloqueios
        </Botao>
      </form>
      {!r ? (
        <p role="status">Carregando bloqueios…</p>
      ) : r.erro ? (
        <p role="alert">
          {r.erro}{" "}
          <Botao aparencia="discreto" onClick={atualizar}>
            Tentar novamente
          </Botao>
        </p>
      ) : (
        <>
          <p role="status">
            {r.dados?.itens.length
              ? r.dados.itens.length === 1
                ? "1 bloqueio nesta página"
                : `${r.dados.itens.length} bloqueios nesta página`
              : "Nenhum bloqueio neste período."}
          </p>
          <ul className="lista-apoio">
            {r.dados?.itens.map((o) => (
              <li key={o.id} className="item-bloqueio">
                <Selo tom={o.ativo ? "aviso" : "neutro"}>{o.ativo ? "Bloqueado" : "Liberado"}</Selo>
                <h3>{motivosBloqueio[o.motivo as keyof typeof motivosBloqueio]}</h3>
                <p>
                  {new Date(o.inicio).toLocaleString("pt-BR", { timeZone: fuso })} até{" "}
                  {new Date(o.fim).toLocaleString("pt-BR", { timeZone: fuso })}
                </p>
                <p>
                  {o.profissionalNome ?? "Sem profissional"} · {o.salaNome ?? "Sem sala"}
                </p>
                <div className="acoes-apoio">
                  {o.ativo && (
                    <Botao
                      aparencia="secundario"
                      disabled={ocupado}
                      onClick={() => {
                        setErro("");
                        setSelecao({ item: o, historico: false });
                        setMotivo("");
                        chaveLiberacao.current = null;
                      }}
                    >
                      Liberar horário
                    </Botao>
                  )}
                  <Botao
                    aparencia="discreto"
                    disabled={ocupado}
                    onClick={() => {
                      setErro("");
                      setSelecao({ item: o, historico: true });
                    }}
                  >
                    Ver histórico do bloqueio
                  </Botao>
                </div>
              </li>
            ))}
          </ul>
          {r.dados?.depois && (
            <Botao aparencia="secundario" onClick={() => setCursor(r.dados!.depois!)}>
              Próxima página de bloqueios
            </Botao>
          )}
          {cursor && (
            <Botao aparencia="discreto" onClick={() => setCursor("")}>
              Primeira página
            </Botao>
          )}
        </>
      )}
      {selecao && (
        <Dialogo
          aberto
          titulo={selecao.historico ? "Histórico do bloqueio" : "Liberar bloqueio"}
          descricao="A liberação mantém o histórico e permite novos agendamentos."
          aoFechar={() => {
            setSelecao(null);
          }}
        >
          {erro && (
            <p role="alert" tabIndex={-1} ref={alertaModal} className="erro-agendamento">
              {erro}
            </p>
          )}
          {selecao.historico ? (
            <Historico recurso="bloqueio" id={selecao.item.id} fuso={fuso} />
          ) : (
            <form
              onSubmit={async (e) => {
                e.preventDefault();
                if (ocupado) return;
                setOcupado(true);
                try {
                  chaveLiberacao.current ??= crypto.randomUUID();
                  await mutacaoJson("/api/agenda/apoio", "POST", {
                    acao: "liberar_bloqueio",
                    dados: {
                      id: selecao.item.id,
                      versao: selecao.item.versao,
                      chavePedido: chaveLiberacao.current,
                      motivo,
                    },
                  });
                  setSelecao(null);
                  atualizar();
                  aoConcluir("Bloqueio liberado. O histórico foi preservado.");
                } catch (e) {
                  falhar(e);
                } finally {
                  setOcupado(false);
                }
              }}
            >
              <fieldset disabled={ocupado}>
                <legend>Justificativa</legend>
                <div className="campo-paciente">
                  <label htmlFor="liberar-motivo">Motivo da liberação *</label>
                  <textarea
                    id="liberar-motivo"
                    required
                    minLength={10}
                    maxLength={200}
                    value={motivo}
                    onChange={(e) => {
                      setMotivo(e.target.value);
                      chaveLiberacao.current = null;
                    }}
                  />
                </div>
                <Botao type="submit">Confirmar liberação</Botao>
              </fieldset>
            </form>
          )}
        </Dialogo>
      )}
    </section>
  );
}
