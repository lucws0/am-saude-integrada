import "server-only";
import { podeGerirFinanceiro } from "@/modules/financeiro/infrastructure/pagina";
import { podeConsultarRepasseProprio } from "@/modules/financeiro/infrastructure/repasse-proprio-pagina";
import { podeReceber } from "@/modules/financeiro/infrastructure/recebimentos-pagina";
import { ehAdmin } from "@/modules/identidade/infrastructure/pagina";
import { podeConfigurarAgenda, podeCriarAgendamento } from "@/modules/agenda/infrastructure/pagina";
import {
  podeAcessarPacientes,
  podeEditarPacientes,
} from "@/modules/pacientes/infrastructure/pagina";
import { especialidadesPermitidas } from "@/modules/prontuario/infrastructure/pagina";
import type { Identidade } from "@/shared/auth/servico";
import { obterBanco } from "@/shared/database/client";
import { podeConsultarIndicadores } from "@/shared/ui/acesso-indicadores";
import type { ContextoAppShell, ItemNavegacao } from "@/shared/ui/app-shell/contexto";

const rotulosFixos: Readonly<Record<string, string>> = {
  acesso: "Minha conta",
  agenda: "Agenda",
  nova: "Nova sessão",
  apoio: "Bloqueios e lista de espera",
  configuracao: "Serviços e horários",
  series: "Séries recorrentes",
  pacientes: "Pacientes",
  prontuario: "Prontuários",
  dashboard: "Indicadores",
  relatorios: "Relatórios",
  fila: "Fila de exportação",
  equipe: "Equipe e acessos",
  financeiro: "Financeiro",
  caixa: "Caixa e despesas",
  repasses: "Apuração de repasses",
  liquidacoes: "Liquidações",
  mensalidades: "Mensalidades",
  pacotes: "Pacotes",
  cobrancas: "Cobranças",
  precos: "Preços e repasses",
  recebimentos: "Recebimentos",
  recibos: "Prévias de recibos",
  inadimplencia: "Inadimplência",
  "correcoes-mensais": "Correções mensais",
  "correcoes-avulsas": "Conferência de sessões avulsas",
  legado: "Diagnóstico do legado",
  "estornos-compartilhados": "Estornos compartilhados",
  "ressarcimentos-pacotes": "Ressarcimento de pacotes",
  "automacao-avulsas": "Automação avulsa",
  "liberacoes-recibos": "Revisão de recibos",
  "meus-repasses": "Meus repasses",
  privacidade: "Privacidade",
  clinica: "Exportação clínica própria",
  solicitacoes: "Solicitações do titular",
  seguranca: "Segurança",
  mfa: "Autenticação em duas etapas",
};

function iniciaisDoNome(nome: string) {
  const partes = nome.trim().split(/\s+/).filter(Boolean);
  const siglas = partes.slice(0, 2).map((parte) => parte[0]?.toUpperCase() ?? "");
  return siglas.join("") || "AM";
}

function perfilVisivel(permissoes: {
  administrador: boolean;
  financeiro: boolean;
  prontuario: boolean;
  agenda: boolean;
  pacientes: boolean;
  repasseProprio: boolean;
}) {
  if (permissoes.administrador && permissoes.financeiro) return "Administração";
  if (permissoes.administrador) return "Administrador";
  if (permissoes.financeiro) return "Financeiro";
  if (permissoes.prontuario || permissoes.agenda || permissoes.pacientes) return "Equipe clínica";
  if (permissoes.repasseProprio) return "Profissional";
  return "Equipe";
}

/** A navegação deriva dos mesmos helpers usados por /acesso; nenhuma fixture entra aqui. */
export async function carregarContextoApp(identidade: Identidade): Promise<ContextoAppShell> {
  const [
    administrador,
    agenda,
    pacientes,
    recebimentos,
    financeiro,
    especialidades,
    repasseProprio,
    indicadores,
    clinica,
    podeAgendar,
    podeEditarPaciente,
  ] = await Promise.all([
    ehAdmin(identidade),
    podeConfigurarAgenda(identidade),
    podeAcessarPacientes(identidade),
    podeReceber(identidade),
    podeGerirFinanceiro(identidade),
    especialidadesPermitidas(identidade),
    podeConsultarRepasseProprio(identidade),
    podeConsultarIndicadores(identidade),
    obterBanco().clinica.findUniqueOrThrow({
      where: { id: identidade.clinicaId },
      select: { nome: true },
    }),
    podeCriarAgendamento(identidade),
    podeEditarPacientes(identidade),
  ]);

  const prontuario = especialidades.length > 0;

  const acoesRapidas: ItemNavegacao[] = [];
  if (podeAgendar) {
    acoesRapidas.push({ titulo: "Nova sessão", href: "/agenda/nova", icone: "agenda" });
  }
  if (pacientes && podeEditarPaciente) {
    acoesRapidas.push({ titulo: "Novo paciente", href: "/pacientes?novo=1", icone: "pacientes" });
  }

  const rotina: ItemNavegacao[] = [
    { titulo: "Minha conta", href: "/acesso", icone: "visao-geral" },
  ];
  if (agenda) rotina.push({ titulo: "Agenda", href: "/agenda", icone: "agenda" });
  if (pacientes) rotina.push({ titulo: "Pacientes", href: "/pacientes", icone: "pacientes" });
  if (prontuario) rotina.push({ titulo: "Prontuários", href: "/prontuario", icone: "prontuario" });

  const gestao: ItemNavegacao[] = [];
  if (indicadores) {
    gestao.push({ titulo: "Indicadores", href: "/dashboard", icone: "grafico" });
    gestao.push({ titulo: "Relatórios", href: "/relatorios", icone: "relatorios" });
  }
  if (financeiro || recebimentos || repasseProprio) {
    gestao.push({ titulo: "Financeiro", href: "/financeiro", icone: "financeiro" });
  }
  if (administrador) {
    gestao.push({ titulo: "Equipe e acessos", href: "/equipe", icone: "equipe" });
  }

  const financeiroItens: ItemNavegacao[] = [];
  if (recebimentos) {
    financeiroItens.push({
      titulo: "Recebimentos",
      href: "/financeiro/recebimentos",
      icone: "financeiro",
    });
  }
  if (financeiro) {
    financeiroItens.push(
      { titulo: "Caixa e despesas", href: "/financeiro/caixa", icone: "financeiro" },
      { titulo: "Apuração de repasses", href: "/financeiro/repasses", icone: "financeiro" },
      { titulo: "Mensalidades", href: "/financeiro/mensalidades", icone: "financeiro" },
      { titulo: "Pacotes de sessões", href: "/financeiro/pacotes", icone: "financeiro" },
      { titulo: "Cobranças", href: "/financeiro/cobrancas", icone: "financeiro" },
      { titulo: "Preços e repasses", href: "/financeiro/precos", icone: "financeiro" },
    );
  }
  if (repasseProprio) {
    financeiroItens.push({
      titulo: "Meus repasses",
      href: "/meus-repasses",
      icone: "financeiro",
    });
  }
  if (administrador && financeiro) {
    financeiroItens.push(
      { titulo: "Correções mensais", href: "/financeiro/correcoes-mensais", icone: "financeiro" },
      { titulo: "Correções avulsas", href: "/financeiro/correcoes-avulsas", icone: "financeiro" },
      { titulo: "Legado financeiro", href: "/financeiro/legado", icone: "financeiro" },
      {
        titulo: "Ressarcimento de pacotes",
        href: "/financeiro/ressarcimentos-pacotes",
        icone: "financeiro",
      },
      {
        titulo: "Automação avulsa",
        href: "/financeiro/automacao-avulsas",
        icone: "financeiro",
      },
      {
        titulo: "Revisão de recibos",
        href: "/financeiro/liberacoes-recibos",
        icone: "financeiro",
      },
      {
        titulo: "Estornos compartilhados",
        href: "/financeiro/estornos-compartilhados",
        icone: "financeiro",
      },
    );
  }

  const conta: ItemNavegacao[] = [];
  if (prontuario) {
    conta.push({
      titulo: "Privacidade clínica",
      href: "/privacidade/clinica",
      icone: "privacidade",
    });
  }
  if (administrador) {
    conta.push({
      titulo: "Solicitações de privacidade",
      href: "/privacidade/solicitacoes",
      icone: "privacidade",
    });
  }
  conta.push({
    titulo: "Segurança da conta",
    href: "/seguranca/mfa",
    icone: "seguranca",
  });

  const grupos = [
    { titulo: "Rotina da clínica", itens: rotina },
    ...(gestao.length ? [{ titulo: "Gestão e equipe", itens: gestao }] : []),
    { titulo: "Conta e segurança", itens: conta },
  ];

  const todosOsItens = [...rotina, ...gestao, ...conta, ...financeiroItens];
  const rotulos: Record<string, string> = {};
  for (const item of todosOsItens) {
    const partes = item.href.split("/").filter(Boolean);
    const ultima = partes[partes.length - 1];
    if (ultima) rotulos[ultima] = item.titulo;
  }
  Object.assign(rotulos, rotulosFixos);

  return {
    usuario: {
      nome: identidade.nome,
      iniciais: iniciaisDoNome(identidade.nome),
      perfil: perfilVisivel({
        administrador,
        financeiro,
        prontuario,
        agenda,
        pacientes,
        repasseProprio,
      }),
    },
    clinica: { nome: clinica.nome },
    grupos,
    submenus: financeiroItens.length ? { "/financeiro": financeiroItens } : {},
    acoesRapidas,
    rotulos,
  };
}
