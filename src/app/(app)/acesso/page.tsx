import Link from "next/link";
import { podeConsultarRepasseProprio } from "@/modules/financeiro/infrastructure/repasse-proprio-pagina";
import { podeReceber } from "@/modules/financeiro/infrastructure/recebimentos-pagina";
import { podeGerirFinanceiro } from "@/modules/financeiro/infrastructure/pagina";
import { ehAdmin } from "@/modules/identidade/infrastructure/pagina";
import { exigirIdentidade } from "@/shared/auth/pagina";
import { podeConsultarIndicadores } from "@/shared/ui/acesso-indicadores";
import { Icone, type IconeNome } from "@/shared/ui/icones";
import { podeAcessarPacientes } from "@/modules/pacientes/infrastructure/pagina";
import { podeConfigurarAgenda } from "@/modules/agenda/infrastructure/pagina";
import { especialidadesPermitidas } from "@/modules/prontuario/infrastructure/pagina";
import "./acesso-inicio.css";

export const metadata = {
  title: "Minha conta | AM Saúde Integrada",
  robots: { index: false, follow: false },
};
export const dynamic = "force-dynamic";

type Cartao = Readonly<{
  titulo: string;
  descricao: string;
  href: string;
  icone: IconeNome;
  condicao: boolean;
}>;

export default async function Acesso() {
  const identidade = await exigirIdentidade();
  const [
    repasseProprio,
    administrador,
    agenda,
    pacientes,
    recebimentos,
    financeiro,
    especialidades,
    indicadores,
  ] = await Promise.all([
    podeConsultarRepasseProprio(identidade),
    ehAdmin(identidade),
    podeConfigurarAgenda(identidade),
    podeAcessarPacientes(identidade),
    podeReceber(identidade),
    podeGerirFinanceiro(identidade),
    especialidadesPermitidas(identidade),
    podeConsultarIndicadores(identidade),
  ]);
  const prontuario = especialidades.length > 0;

  const cartoes: Cartao[] = [
    {
      titulo: "Agenda da clínica",
      descricao: "Sessões, horários e bloqueios do dia a dia.",
      href: "/agenda",
      icone: "agenda",
      condicao: agenda,
    },
    {
      titulo: "Pacientes",
      descricao: "Cadastros, vínculos e histórico administrativo.",
      href: "/pacientes",
      icone: "pacientes",
      condicao: pacientes,
    },
    {
      titulo: "Prontuários",
      descricao: "Registros clínicos conforme sua habilitação.",
      href: "/prontuario",
      icone: "prontuario",
      condicao: prontuario,
    },
    {
      titulo: "Indicadores",
      descricao: "Números e acompanhamento da operação.",
      href: "/dashboard",
      icone: "grafico",
      condicao: indicadores,
    },
    {
      titulo: "Relatórios",
      descricao: "Exportações e relatórios institucionais.",
      href: "/relatorios",
      icone: "relatorios",
      condicao: indicadores,
    },
    {
      titulo: "Equipe e acessos",
      descricao: "Usuários, perfis e credenciais da equipe.",
      href: "/equipe",
      icone: "equipe",
      condicao: administrador,
    },
    {
      titulo: "Recebimentos",
      descricao: "Pagamentos recebidos e sua conciliação.",
      href: "/financeiro/recebimentos",
      icone: "financeiro",
      condicao: recebimentos,
    },
    {
      titulo: "Caixa e despesas",
      descricao: "Entradas, saídas e fechamento diário.",
      href: "/financeiro/caixa",
      icone: "financeiro",
      condicao: financeiro,
    },
    {
      titulo: "Apuração de repasses",
      descricao: "Bases, cálculos e liquidações.",
      href: "/financeiro/repasses",
      icone: "financeiro",
      condicao: financeiro,
    },
    {
      titulo: "Mensalidades",
      descricao: "Cobranças recorrentes de psicoterapia.",
      href: "/financeiro/mensalidades",
      icone: "financeiro",
      condicao: financeiro,
    },
    {
      titulo: "Pacotes de sessões",
      descricao: "Composição, preços e consumo de pacotes.",
      href: "/financeiro/pacotes",
      icone: "financeiro",
      condicao: financeiro,
    },
    {
      titulo: "Cobranças",
      descricao: "Emissão e acompanhamento de cobranças.",
      href: "/financeiro/cobrancas",
      icone: "financeiro",
      condicao: financeiro,
    },
    {
      titulo: "Preços e repasses",
      descricao: "Política de valores e rateios por profissional.",
      href: "/financeiro/precos",
      icone: "financeiro",
      condicao: financeiro,
    },
    {
      titulo: "Meus repasses",
      descricao: "Sua produção financeira individual.",
      href: "/meus-repasses",
      icone: "financeiro",
      condicao: repasseProprio,
    },
    {
      titulo: "Serviços e horários",
      descricao: "Configuração da agenda da clínica.",
      href: "/agenda/configuracao",
      icone: "agenda",
      condicao: agenda,
    },
    {
      titulo: "Agendar sessão",
      descricao: "Criar um novo atendimento.",
      href: "/agenda/nova",
      icone: "agenda",
      condicao: agenda,
    },
  ];

  const graficos = cartoes.filter((cartao) => cartao.condicao);

  const todosOsVinculos: Cartao[] = [
    {
      titulo: "Correções mensais",
      descricao: "Conferência das correções apuradas.",
      href: "/financeiro/correcoes-mensais",
      icone: "documento",
      condicao: administrador && financeiro,
    },
    {
      titulo: "Correções avulsas",
      descricao: "Conferência de sessões avulsas.",
      href: "/financeiro/correcoes-avulsas",
      icone: "documento",
      condicao: administrador && financeiro,
    },
    {
      titulo: "Legado financeiro",
      descricao: "Diagnóstico e conciliação do legado.",
      href: "/financeiro/legado",
      icone: "documento",
      condicao: administrador && financeiro,
    },
    {
      titulo: "Ressarcimento de pacotes",
      descricao: "Encerramento e ressarcimento.",
      href: "/financeiro/ressarcimentos-pacotes",
      icone: "documento",
      condicao: administrador && financeiro,
    },
    {
      titulo: "Automação avulsa",
      descricao: "Condições de cobrança automática.",
      href: "/financeiro/automacao-avulsas",
      icone: "documento",
      condicao: administrador && financeiro,
    },
    {
      titulo: "Revisão de recibos",
      descricao: "Liberação técnica de recibos.",
      href: "/financeiro/liberacoes-recibos",
      icone: "documento",
      condicao: administrador && financeiro,
    },
    {
      titulo: "Estornos compartilhados",
      descricao: "Reversão de parcelas pagas.",
      href: "/financeiro/estornos-compartilhados",
      icone: "documento",
      condicao: financeiro,
    },
    {
      titulo: "Privacidade clínica",
      descricao: "Exportação das suas especialidades.",
      href: "/privacidade/clinica",
      icone: "privacidade",
      condicao: prontuario,
    },
    {
      titulo: "Solicitações de privacidade",
      descricao: "Pedidos de titulares e aprovações.",
      href: "/privacidade/solicitacoes",
      icone: "privacidade",
      condicao: administrador,
    },
    {
      titulo: "Segurança da conta",
      descricao: "Segundo fator e códigos de recuperação.",
      href: "/seguranca/mfa",
      icone: "seguranca",
      condicao: true,
    },
  ];
  const vinculos = todosOsVinculos.filter((cartao) => cartao.condicao);

  return (
    <div className="acesso-inicio">
      <main id="conteudo" tabIndex={-1} className="acesso-inicio-miolo">
        <header className="acesso-boas-vindas">
          <p className="acesso-sobre-titulo">Visão geral</p>
          <h1>Olá, {identidade.nome}.</h1>
          <p>
            Sua sessão está ativa. Escolha um módulo para continuar — apenas os acessos do seu
            perfil aparecem aqui e na navegação lateral.
          </p>
        </header>

        <section aria-labelledby="acesso-modulos">
          <div className="acesso-secao-cabecalho">
            <h2 id="acesso-modulos">Acesso rápido</h2>
            <p>{graficos.length} módulos disponíveis</p>
          </div>
          {graficos.length ? (
            <div className="acesso-grade">
              {graficos.map((cartao) => (
                <Link
                  key={cartao.href}
                  href={cartao.href}
                  prefetch={false}
                  className="acesso-cartao"
                >
                  <span className="acesso-cartao-icone">
                    <Icone nome={cartao.icone} tamanho={20} />
                  </span>
                  <span className="acesso-cartao-texto">
                    <strong>{cartao.titulo}</strong>
                    <small>{cartao.descricao}</small>
                  </span>
                  <Icone nome="seta-direita" tamanho={18} className="acesso-cartao-seta" />
                </Link>
              ))}
            </div>
          ) : (
            <p className="acesso-vazio" role="status">
              Nenhum módulo adicional está disponível para este perfil.
            </p>
          )}
        </section>

        <section aria-labelledby="acesso-vinculos">
          <div className="acesso-secao-cabecalho">
            <h2 id="acesso-vinculos">Conferências e conta</h2>
            <p>Ferramentas específicas do seu perfil</p>
          </div>
          <div className="acesso-lista">
            {vinculos.map((cartao) => (
              <Link key={cartao.href} href={cartao.href} prefetch={false} className="acesso-linha">
                <Icone nome={cartao.icone} tamanho={18} />
                <span>
                  <strong>{cartao.titulo}</strong>
                  <small>{cartao.descricao}</small>
                </span>
                <Icone nome="seta-direita" tamanho={16} />
              </Link>
            ))}
          </div>
        </section>
      </main>
    </div>
  );
}
