"use client";
import { useRef, useState, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { mutacaoJson, FalhaRequisicao } from "@/shared/http/cliente";
import { useNotificacoes } from "@/shared/ui/notificacoes/Notificacoes";
import {
  PERFIS_DISPONIVEIS,
  CODIGOS_PERFIL,
  type CodigoPerfil,
  type UsuarioResumo,
} from "@/modules/identidade/domain/perfis";

type Lista = { usuarios: UsuarioResumo[]; proximo: string | null };
export function Equipe({ inicial, meuId }: { inicial: Lista; meuId: string }) {
  const { notificar } = useNotificacoes();
  const [usuarios, setUsuarios] = useState(inicial.usuarios);
  const [proximo, setProximo] = useState(inicial.proximo);
  const [carregando, setCarregando] = useState(false);
  const [selecionado, setSelecionado] = useState<string | null>(null);
  const router = useRouter();
  function atualizar(usuario: UsuarioResumo, mensagem: string) {
    notificar(mensagem);
    const antigo = usuarios.find((u) => u.id === usuario.id);
    setUsuarios((atuais) =>
      atuais.some((u) => u.id === usuario.id)
        ? atuais.map((u) => (u.id === usuario.id ? usuario : u))
        : [...atuais, usuario],
    );
    setSelecionado(usuario.id);
    if (
      usuario.id === meuId &&
      antigo &&
      (antigo.ativo !== usuario.ativo || antigo.perfis.join() !== usuario.perfis.join())
    ) {
      router.replace("/login");
      router.refresh();
    }
  }
  function abrirEditor(id: string | null) {
    setSelecionado(id);
    requestAnimationFrame(() => {
      const editor = document.getElementById("editor-equipe");
      editor?.focus({ preventScroll: true });
      if (window.matchMedia("(max-width: 900px)").matches)
        editor?.scrollIntoView({ block: "start" });
    });
  }
  async function carregarMais() {
    setCarregando(true);
    try {
      const resposta = await fetch(`/api/usuarios?depois=${encodeURIComponent(proximo ?? "")}`, {
        cache: "no-store",
      });
      if (!resposta.ok) throw new Error("Não foi possível carregar a equipe. Atualize a página.");
      const dados: Lista = await resposta.json();
      setUsuarios((atuais) => [
        ...atuais,
        ...dados.usuarios.filter((u) => !atuais.some((a) => a.id === u.id)),
      ]);
      setProximo(dados.proximo);
    } catch (e) {
      notificar(e instanceof Error ? e.message : "Tente novamente.", "erro");
    } finally {
      setCarregando(false);
    }
  }
  const usuario = usuarios.find((u) => u.id === selecionado);
  return (
    <div>
      <div className="grade-equipe">
        <section aria-labelledby="lista-titulo">
          <div className="titulo-lista-equipe">
            <h2 id="lista-titulo">Pessoas da equipe</h2>
            <button className="botao-equipe" onClick={() => abrirEditor(null)}>
              Convidar pessoa
            </button>
          </div>
          <ul className="lista-equipe">
            {usuarios.map((u) => (
              <li key={u.id}>
                <button
                  className="pessoa-equipe"
                  aria-label={`Editar acesso de ${u.nome}`}
                  aria-pressed={selecionado === u.id}
                  onClick={() => abrirEditor(u.id)}
                >
                  <span className="nome-equipe">
                    {u.nome}
                    {u.id === meuId ? " (você)" : ""}
                  </span>
                  <span className="email-equipe">{u.email}</span>
                  <span className={`situacao-equipe situacao-${u.situacao}`}>
                    {u.situacao === "ativo"
                      ? "Ativo"
                      : u.situacao === "pendente"
                        ? "Convite pendente"
                        : "Inativo"}
                  </span>
                  <span className="perfis-equipe">
                    {u.perfis.map((p) => PERFIS_DISPONIVEIS[p]).join(" · ")}
                  </span>
                </button>
              </li>
            ))}
          </ul>
          {proximo && (
            <button
              className="botao-equipe secundario"
              disabled={carregando}
              onClick={carregarMais}
            >
              {carregando ? "Carregando…" : "Carregar mais pessoas"}
            </button>
          )}
        </section>
        <section
          className="editor-equipe"
          id="editor-equipe"
          tabIndex={-1}
          aria-label={usuario ? "Editar pessoa" : "Convidar pessoa"}
        >
          <EditorUsuario
            key={usuario ? `${usuario.id}-${usuario.versao}` : "convite"}
            usuario={usuario}
            onSalvar={atualizar}
          />
        </section>
      </div>
    </div>
  );
}
function EditorUsuario({
  usuario,
  onSalvar,
}: {
  usuario?: UsuarioResumo;
  onSalvar: (u: UsuarioResumo, mensagem: string) => void;
}) {
  const router = useRouter();
  const [perfis, setPerfis] = useState<CodigoPerfil[]>(usuario?.perfis ?? ["recepcao"]);
  const [enviando, setEnviando] = useState(false);
  const [erro, setErro] = useState("");
  const [confirmar, setConfirmar] = useState(false);
  const botaoDesativar = useRef<HTMLButtonElement>(null);
  const painelConfirmacao = useRef<HTMLDivElement>(null);
  function pedirDesativacao() {
    setConfirmar(true);
    requestAnimationFrame(() => {
      painelConfirmacao.current?.focus({ preventScroll: true });
      painelConfirmacao.current?.scrollIntoView({ block: "nearest" });
    });
  }
  function cancelarDesativacao() {
    setConfirmar(false);
    botaoDesativar.current?.focus();
  }
  function falha(e: unknown) {
    setErro(e instanceof Error ? e.message : "Não foi possível salvar.");
    if (e instanceof FalhaRequisicao && e.status === 401) {
      router.replace("/login");
      router.refresh();
    }
  }
  function marcar(perfil: CodigoPerfil, marcado: boolean) {
    setPerfis((atuais) => (marcado ? [...atuais, perfil] : atuais.filter((p) => p !== perfil)));
  }
  async function salvar(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (enviando) return;
    const form = new FormData(evento.currentTarget);
    setErro("");
    if (!perfis.length) {
      setErro("Selecione pelo menos um perfil.");
      return;
    }
    setEnviando(true);
    try {
      const dados = usuario
        ? { nome: form.get("nome"), perfis, versao: usuario.versao }
        : { nome: form.get("nome"), email: form.get("email"), perfis };
      const resultado = await mutacaoJson<{ usuario: UsuarioResumo }>(
        usuario ? `/api/usuarios/${usuario.id}` : "/api/usuarios",
        usuario ? "PATCH" : "POST",
        dados,
      );
      onSalvar(
        resultado.usuario,
        usuario ? "Acesso atualizado." : "Convite emitido. A pessoa definirá sua própria senha.",
      );
    } catch (e) {
      falha(e);
    } finally {
      setEnviando(false);
    }
  }
  async function cadastrarHabilitacao(evento: FormEvent<HTMLFormElement>) {
    evento.preventDefault();
    if (!usuario || enviando) return;
    const form = new FormData(evento.currentTarget);
    const especialidade = String(form.get("especialidade"));
    setEnviando(true);
    setErro("");
    try {
      const resultado = await mutacaoJson<{ usuario: UsuarioResumo }>(
        `/api/usuarios/${usuario.id}`,
        "PATCH",
        {
          versao: usuario.versao,
          habilitacao: {
            especialidade,
            conselho: especialidade === "psicologia" ? "CRP" : "CREFITO",
            regiao: String(form.get("regiao")),
            uf: String(form.get("uf")),
            numeroRegistro: String(form.get("numeroRegistro")),
          },
        },
      );
      onSalvar(
        resultado.usuario,
        "Habilitação cadastrada. O profissional já pode ser vinculado a pacientes se a conta estiver ativa.",
      );
    } catch (e) {
      falha(e);
    } finally {
      setEnviando(false);
    }
  }
  async function ativar(ativo: boolean) {
    if (!usuario || enviando) return;
    setEnviando(true);
    setErro("");
    try {
      const resultado = await mutacaoJson<{ usuario: UsuarioResumo }>(
        `/api/usuarios/${usuario.id}`,
        "PATCH",
        { ativo, versao: usuario.versao },
      );
      onSalvar(
        resultado.usuario,
        ativo
          ? "Conta reativada. É necessário entrar novamente."
          : "Conta desativada. Os acessos anteriores foram revogados.",
      );
      setConfirmar(false);
    } catch (e) {
      falha(e);
    } finally {
      setEnviando(false);
    }
  }
  async function reenviar() {
    if (!usuario || enviando) return;
    setEnviando(true);
    setErro("");
    try {
      const resultado = await mutacaoJson<{ usuario: UsuarioResumo }>(
        `/api/usuarios/${usuario.id}/convite`,
        "POST",
        {},
      );
      onSalvar(resultado.usuario, "Novo convite emitido. O link anterior deixou de valer.");
    } catch (e) {
      falha(e);
    } finally {
      setEnviando(false);
    }
  }
  return (
    <div>
      <p className="especialidades">Administração</p>
      <h2>{usuario ? "Editar acesso" : "Convidar pessoa"}</h2>
      <p className="orientacao-acesso">
        {usuario
          ? "Mudanças de perfil encerram sessões e invalidam links pendentes."
          : "Escolha os perfis e envie um link para a pessoa criar sua senha."}
      </p>
      <form method="post" onSubmit={salvar} className="formulario-acesso" aria-busy={enviando}>
        <div>
          <label htmlFor="nome-equipe">Nome completo</label>
          <input
            id="nome-equipe"
            name="nome"
            defaultValue={usuario?.nome ?? ""}
            minLength={2}
            maxLength={150}
            autoComplete="name"
            required
          />
        </div>
        <div>
          <label htmlFor="email-equipe">E-mail de acesso</label>
          <input
            id="email-equipe"
            name="email"
            type="email"
            defaultValue={usuario?.email ?? ""}
            maxLength={254}
            autoCapitalize="none"
            autoComplete="email"
            readOnly={Boolean(usuario)}
            required
          />
        </div>
        <fieldset className="perfis-editor">
          <legend>Perfis de acesso</legend>
          {CODIGOS_PERFIL.map((p) => (
            <label key={p}>
              <input
                type="checkbox"
                checked={perfis.includes(p)}
                onChange={(e) => marcar(p, e.currentTarget.checked)}
              />
              {PERFIS_DISPONIVEIS[p]}
            </label>
          ))}
        </fieldset>
        <button className="botao-acesso" type="submit" disabled={enviando}>
          {enviando ? "Salvando…" : usuario ? "Salvar alterações" : "Enviar convite"}
        </button>
      </form>
      {usuario && usuario.perfis.some((p) => p === "psicologo" || p === "fisioterapeuta") && (
        <form
          method="post"
          onSubmit={cadastrarHabilitacao}
          className="formulario-acesso"
          aria-busy={enviando}
        >
          <h3>Registro profissional</h3>
          <p>
            Cadastre a habilitação para disponibilizar este profissional nos vínculos de pacientes.
          </p>
          <div>
            <label htmlFor="habilitacao-especialidade">Especialidade</label>
            <select id="habilitacao-especialidade" name="especialidade" required>
              <option value="">Selecione</option>
              {usuario.perfis.includes("psicologo") &&
                !usuario.habilitacoes.includes("psicologia") && (
                  <option value="psicologia">Psicologia (CRP)</option>
                )}
              {usuario.perfis.includes("fisioterapeuta") &&
                !usuario.habilitacoes.includes("fisioterapia") && (
                  <option value="fisioterapia">Fisioterapia (CREFITO)</option>
                )}
            </select>
          </div>
          <div>
            <label htmlFor="habilitacao-regiao">Região do conselho</label>
            <input
              id="habilitacao-regiao"
              name="regiao"
              inputMode="numeric"
              pattern="[0-9]{1,3}"
              required
            />
          </div>
          <div>
            <label htmlFor="habilitacao-uf">UF do conselho</label>
            <input id="habilitacao-uf" name="uf" maxLength={2} minLength={2} required />
          </div>
          <div>
            <label htmlFor="habilitacao-numero">Número do registro</label>
            <input id="habilitacao-numero" name="numeroRegistro" maxLength={30} required />
          </div>
          <button
            className="botao-acesso"
            type="submit"
            disabled={
              enviando ||
              !usuario.perfis.some(
                (p) =>
                  (p === "psicologo" && !usuario.habilitacoes.includes("psicologia")) ||
                  (p === "fisioterapeuta" && !usuario.habilitacoes.includes("fisioterapia")),
              )
            }
          >
            Cadastrar habilitação
          </button>
        </form>
      )}
      {usuario && (
        <div className="acoes-conta">
          {!usuario.podeAtivar && (
            <button className="botao-equipe secundario" disabled={enviando} onClick={reenviar}>
              Reenviar convite
            </button>
          )}
          {usuario.ativo || usuario.situacao === "pendente" ? (
            <button
              className="botao-equipe perigo"
              disabled={enviando}
              ref={botaoDesativar}
              onClick={pedirDesativacao}
            >
              {usuario.situacao === "pendente" ? "Cancelar convite" : "Desativar conta"}
            </button>
          ) : (
            usuario.podeAtivar && (
              <button
                className="botao-equipe secundario"
                disabled={enviando}
                onClick={() => ativar(true)}
              >
                Reativar conta
              </button>
            )
          )}
        </div>
      )}
      {confirmar && (
        <div
          className="confirmacao-equipe"
          id="confirmacao-desativacao"
          ref={painelConfirmacao}
          tabIndex={-1}
          role="group"
          aria-label="Confirmar desativação"
        >
          <p>A pessoa perderá o acesso e os links pendentes serão invalidados. Confirmar?</p>
          <div className="acoes-conta">
            <button
              className="botao-equipe perigo"
              disabled={enviando}
              onClick={() => ativar(false)}
            >
              Confirmar desativação
            </button>
            <button
              className="botao-equipe secundario"
              disabled={enviando}
              onClick={cancelarDesativacao}
            >
              Voltar
            </button>
          </div>
        </div>
      )}
      <p role="alert" aria-label="Erro na gestão da equipe" className="erro-acesso">
        {erro}
      </p>
    </div>
  );
}
