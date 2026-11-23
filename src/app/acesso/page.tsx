import Link from "next/link";
import { podeConsultarRepasseProprio } from "@/modules/financeiro/infrastructure/repasse-proprio-pagina";
import { podeReceber } from "@/modules/financeiro/infrastructure/recebimentos-pagina";
import { podeGerirFinanceiro } from "@/modules/financeiro/infrastructure/pagina";
import { ehAdmin } from "@/modules/identidade/infrastructure/pagina";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { podeConsultarIndicadores } from "@/shared/ui/acesso-indicadores";
import { Sair } from "./sair";
import { podeAcessarPacientes } from "@/modules/pacientes/infrastructure/pagina";
import { podeConfigurarAgenda } from "@/modules/agenda/infrastructure/pagina";
import { especialidadesPermitidas } from "@/modules/prontuario/infrastructure/pagina";
import "../login/acesso.css";

export const metadata = {
  title: "Minha conta | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";
export default async function Acesso() {
  const identidade = await exigirIdentidade();
  const repasseProprio = await podeConsultarRepasseProprio(identidade);
  const administrador = await ehAdmin(identidade);
  const agenda = await podeConfigurarAgenda(identidade);
  const pacientes = await podeAcessarPacientes(identidade);
  const recebimentos = await podeReceber(identidade);
  const financeiro = await podeGerirFinanceiro(identidade);
  const prontuario = (await especialidadesPermitidas(identidade)).length > 0;
  const indicadores = await podeConsultarIndicadores(identidade);
  return (
    <div className="pagina-acesso">
      <header className="cabecalho">
        <span className="marca" aria-hidden="true">
          am
        </span>
        <p>AM Saúde Integrada</p>
      </header>
      <main id="conteudo" tabIndex={-1} className="grade-acesso">
        <section className="introducao-acesso">
          <p className="especialidades">Acesso da equipe</p>
          <h1>Olá, {identidade.nome}.</h1>
          <p>
            Sua sessão está ativa. Acesse os cadastros e ferramentas disponíveis para seu perfil.
          </p>
        </section>
        <section className="painel-acesso" aria-labelledby="conta">
          <h2 id="conta">Minha conta</h2>
          <p className="orientacao-acesso">
            Ao terminar seu trabalho, encerre o acesso neste dispositivo.
          </p>
          {administrador && (
            <Link className="link-acesso-inicial" href="/equipe">
              Equipe e acessos
            </Link>
          )}
          {indicadores && (
            <Link className="link-acesso-inicial" prefetch={false} href="/dashboard">
              Indicadores da clínica
            </Link>
          )}
          {indicadores && (
            <Link className="link-acesso-inicial" prefetch={false} href="/relatorios">
              Relatórios e exportações
            </Link>
          )}
          {administrador && (
            <Link className="link-acesso-inicial" prefetch={false} href="/privacidade/solicitacoes">
              Solicitações de privacidade
            </Link>
          )}
          {pacientes && (
            <Link className="link-acesso-inicial" href="/pacientes">
              Pacientes
            </Link>
          )}
          {agenda && (
            <Link className="link-acesso-inicial" href="/agenda/configuracao">
              Serviços e horários
            </Link>
          )}
          {agenda && (
            <Link className="link-acesso-inicial" href="/agenda/nova">
              Agendar sessão
            </Link>
          )}
          {agenda && (
            <Link className="link-acesso-inicial" href="/agenda">
              Agenda da clínica
            </Link>
          )}
          {prontuario && (
            <Link className="link-acesso-inicial" href="/prontuario">
              Prontuários
            </Link>
          )}
          {prontuario && (
            <Link className="link-acesso-inicial" prefetch={false} href="/privacidade/clinica">
              Privacidade clínica própria
            </Link>
          )}
          {repasseProprio && (
            <Link className="link-acesso-inicial" prefetch={false} href="/meus-repasses">
              Meus repasses
            </Link>
          )}
          {recebimentos && (
            <Link className="link-acesso-inicial" href="/financeiro/recebimentos">
              Recebimentos
            </Link>
          )}
          {financeiro && (
            <Link className="link-acesso-inicial" prefetch={false} href="/financeiro/repasses">
              Apuração de repasses
            </Link>
          )}
          {financeiro && (
            <Link className="link-acesso-inicial" prefetch={false} href="/financeiro/caixa">
              Caixa e despesas
            </Link>
          )}
          {financeiro && (
            <Link className="link-acesso-inicial" href="/financeiro/mensalidades">
              Mensalidades de psicoterapia
            </Link>
          )}
          {administrador && financeiro && (
            <Link className="link-acesso-inicial" href="/financeiro/correcoes-mensais">
              Conferência de correções mensais
            </Link>
          )}
          {administrador && financeiro && (
            <Link className="link-acesso-inicial" prefetch={false} href="/financeiro/legado">
              Diagnóstico do legado financeiro
            </Link>
          )}
          {administrador && financeiro && (
            <Link className="link-acesso-inicial" href="/financeiro/correcoes-avulsas">
              Conferência de sessões avulsas
            </Link>
          )}
          {financeiro && (
            <Link className="link-acesso-inicial" href="/financeiro/pacotes">
              Pacotes de sessões
            </Link>
          )}
          {financeiro && (
            <Link className="link-acesso-inicial" href="/financeiro/cobrancas">
              Cobranças
            </Link>
          )}
          {financeiro && (
            <Link className="link-acesso-inicial" href="/financeiro/precos">
              Preços e repasses
            </Link>
          )}
          {financeiro && (
            <Link
              className="link-acesso-inicial"
              prefetch={false}
              href="/financeiro/estornos-compartilhados"
            >
              Estornos compartilhados
            </Link>
          )}
          {administrador && financeiro && (
            <>
              <Link
                className="link-acesso-inicial"
                prefetch={false}
                href="/financeiro/ressarcimentos-pacotes"
              >
                Encerramento e ressarcimento de pacotes
              </Link>
              <Link
                className="link-acesso-inicial"
                prefetch={false}
                href="/financeiro/automacao-avulsas"
              >
                Condições de automação avulsa
              </Link>
              <Link
                className="link-acesso-inicial"
                prefetch={false}
                href="/financeiro/liberacoes-recibos"
              >
                Revisão técnica de recibos
              </Link>
            </>
          )}
          <Link className="link-acesso-inicial" prefetch={false} href="/seguranca/mfa">
            Segurança da conta e segundo fator
          </Link>
          <Sair />
        </section>
      </main>
      <footer className="rodape">AM Saúde Integrada · Psicologia e Fisioterapia</footer>
    </div>
  );
}
