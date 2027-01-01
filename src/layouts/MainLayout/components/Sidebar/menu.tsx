import type { ReactNode } from "react";

import type { ModuleKey } from "../../../../types/permissions";

import {
  ArrowLeftRight,
  Banknote,
  Boxes,
  BarChart3,
  Brain,
  Briefcase,
  Calculator,
  FileDown,
  FileText,
  Package,
  Wrench,
  CalendarCheck,
  CalendarDays,
  Building2,
  ClipboardList,
  CreditCard,
  FolderTree,
  HandCoins,
  HeartHandshake,
  History,
  Layers,
  ShieldCheck,
  SmartphoneNfc,
  House,
  IdCard,
  Landmark,
  LineChart,
  ListChecks,
  PieChart,
  Plug,
  Receipt,
  Scale,
  Settings,
  Store,
  TrendingUp,
  Truck,
  UserCog,
  UserRound,
  Users,
  Wallet
} from "lucide-react";

export type MenuLink = {
  title: string;
  to: string;
  icon: ReactNode;
  end?: boolean;
  /** Tela com permissão própria: some do menu sem "Ver" */
  module?: ModuleKey;
  /** Recurso extra do plano (conciliacao, open_finance, google_agenda) */
  feature?: string;
  /** Só aparece para a conta master (ID 1) */
  masterOnly?: boolean;
};

export type MenuGroup = {
  id: string;
  title: string;
  icon: ReactNode;
  items: MenuLink[];
};

export type MenuEntry =
  | ({ kind: "link" } & MenuLink)
  | ({ kind: "group" } & MenuGroup);

/** Menu lateral: telas soltas e grupos com submenus. */
export const MENU: MenuEntry[] = [
  {
    kind: "group",
    id: "master",
    title: "Painel Master",
    icon: <ShieldCheck size={18} />,
    items: [
      { title: "Clientes", to: "/master/clientes", icon: <Building2 size={17} />, masterOnly: true },
      { title: "Planos", to: "/master/planos", icon: <Layers size={17} />, masterOnly: true },
      { title: "Registro dos clientes", to: "/master/registro", icon: <History size={17} />, masterOnly: true }
    ]
  },
  { kind: "link", title: "Dashboard", to: "/", icon: <House size={18} />, end: true, module: "painel" },
  { kind: "link", title: "Agenda", to: "/agenda", icon: <CalendarDays size={18} />, module: "agenda" },
  {
    kind: "group",
    id: "cadastros",
    title: "Cadastros",
    icon: <ClipboardList size={18} />,
    items: [
      { title: "Clientes", to: "/clientes", icon: <Users size={17} />, module: "clientes" },
      { title: "Fornecedores", to: "/fornecedores", icon: <Truck size={17} />, module: "fornecedores" },
      { title: "Colaboradores", to: "/colaboradores", icon: <IdCard size={17} />, module: "colaboradores" }
    ]
  },
  {
    kind: "group",
    id: "cadastros-gerenciais",
    title: "Cadastros Gerenciais",
    icon: <FolderTree size={18} />,
    items: [
      { title: "Contas Gerenciais", to: "/contas-gerenciais", icon: <FolderTree size={17} />, module: "contas_gerenciais" },
      { title: "Centro de Custos", to: "/centros-de-custos", icon: <PieChart size={17} />, module: "contas_gerenciais" },
      { title: "Centro de Lucros", to: "/centros-de-lucros", icon: <TrendingUp size={17} />, module: "contas_gerenciais" },
      { title: "Unidade de Negócios", to: "/unidades-de-negocios", icon: <Store size={17} />, module: "contas_gerenciais" }
    ]
  },
  {
    kind: "group",
    id: "contas-pagar-receber",
    title: "Gestão de Contas a Pagar/Receber",
    icon: <Receipt size={18} />,
    items: [
      { title: "Contas a Pagar", to: "/contas-pagar", icon: <Wallet size={17} />, module: "contas_pagar" },
      { title: "Contas a Receber", to: "/contas-receber", icon: <HandCoins size={17} />, module: "contas_receber" }
    ]
  },
  {
    kind: "group",
    id: "gestao-bancaria",
    title: "Gestão Bancária",
    icon: <Landmark size={18} />,
    items: [
      { title: "Cadastro de bancos", to: "/bancos", icon: <Landmark size={17} />, module: "contas_bancarias" },
      { title: "Movimento Financeiro", to: "/movimento-financeiro", icon: <ArrowLeftRight size={17} />, module: "contas_bancarias" },
      { title: "Conciliação Bancária", to: "/conciliacao", icon: <ListChecks size={17} />, module: "contas_bancarias", feature: "conciliacao" },
      { title: "Cartões de Crédito", to: "/cartoes", icon: <CreditCard size={17} />, module: "cartoes" },
      { title: "Máquinas de Cartão", to: "/maquinas-de-cartao", icon: <SmartphoneNfc size={17} />, module: "contas_bancarias" }
    ]
  },
  {
    kind: "group",
    id: "caixa",
    title: "Caixa",
    icon: <Banknote size={18} />,
    items: [
      { title: "Caixa", to: "/caixa/pdv", icon: <Calculator size={17} />, module: "caixa" },
      { title: "Controle de caixa", to: "/caixa", icon: <Banknote size={17} />, end: true, module: "caixa" },
      { title: "Cadastro de caixas", to: "/caixa/cadastro", icon: <ClipboardList size={17} />, module: "caixa" }
    ]
  },
  {
    kind: "group",
    id: "psicologia",
    title: "Psicologia",
    icon: <Brain size={18} />,
    items: [
      { title: "Painel", to: "/psicologia/painel", icon: <PieChart size={17} />, module: "psicologia" },
      { title: "Pacientes", to: "/psicologia/pacientes", icon: <HeartHandshake size={17} />, module: "psicologia" },
      { title: "Sessões", to: "/psicologia/sessoes", icon: <CalendarCheck size={17} />, module: "psicologia" },
      { title: "Cobrança e recibos", to: "/psicologia/cobrancas", icon: <Receipt size={17} />, module: "psicologia" }
    ]
  },
  {
    kind: "group",
    id: "produtos",
    title: "Produtos",
    icon: <Package size={18} />,
    items: [
      { title: "Cadastro de produtos", to: "/produtos/cadastro", icon: <Package size={17} />, module: "produtos" },
      { title: "Importação de NF-e", to: "/produtos/importacao-nfe", icon: <FileDown size={17} />, module: "importacao_nfe" },
      { title: "Movimentação de estoque", to: "/produtos/estoque", icon: <Boxes size={17} />, module: "estoque" }
    ]
  },
  {
    kind: "group",
    id: "servicos",
    title: "Serviços",
    icon: <Briefcase size={18} />,
    items: [
      { title: "Nota de serviço", to: "/servicos/notas", icon: <FileText size={17} />, module: "notas_servico" },
      { title: "Cadastro de serviços", to: "/servicos/cadastro", icon: <Wrench size={17} />, module: "servicos" }
    ]
  },
  {
    kind: "group",
    id: "relatorios",
    title: "Relatórios",
    icon: <BarChart3 size={18} />,
    items: [
      { title: "Geral", to: "/relatorios", icon: <LineChart size={17} />, end: true, module: "relatorios" },
      { title: "Fluxo projetado", to: "/relatorios/fluxo-projetado", icon: <TrendingUp size={17} />, module: "relatorios" },
      { title: "Fechamento de caixa", to: "/relatorios/fechamento-de-caixa", icon: <Banknote size={17} />, module: "relatorios" },
      { title: "Quebra de caixa", to: "/relatorios/quebra-de-caixa", icon: <Scale size={17} />, module: "relatorios" },
      { title: "Sessões psicologia", to: "/relatorios/sessoes-psicologia", icon: <CalendarCheck size={17} />, module: "psicologia" },
      { title: "Financeiro psicologia", to: "/relatorios/financeiro-psicologia", icon: <HandCoins size={17} />, module: "psicologia" }
    ]
  },
  {
    kind: "group",
    id: "configuracoes",
    title: "Configurações",
    icon: <Settings size={18} />,
    items: [
      { title: "Empresas", to: "/configuracoes/empresas", icon: <Building2 size={17} /> },
      { title: "Usuários e permissões", to: "/configuracoes/usuarios", icon: <UserCog size={17} /> },
      { title: "Meu perfil", to: "/configuracoes/perfil", icon: <UserRound size={17} /> },
      { title: "Integrações", to: "/configuracoes/integracoes", icon: <Plug size={17} /> },
      { title: "Registro de atividades", to: "/configuracoes/atividades", icon: <History size={17} /> }
    ]
  }
];

/** Título de cada tela, para o topo. */
export const PAGE_TITLES: Record<string, string> = {
  "/": "Painel inicial",
  ...Object.fromEntries(
    MENU.flatMap(entry =>
      entry.kind === "link"
        ? [[entry.to, entry.title]]
        : entry.items.map(item => [item.to, item.title])
    ).filter(([to]) => to !== "/")
  ),
  // No menu o item se chama "Geral"; no topo, "Relatórios"
  "/relatorios": "Relatórios"
};

/** Título da tela atual, incluindo as telas com código no endereço. */
export function pageTitleFor(pathname: string): string | undefined {
  if (PAGE_TITLES[pathname]) {
    return PAGE_TITLES[pathname];
  }

  if (pathname === "/configuracoes/empresas/nova") {
    return "Nova empresa";
  }

  if (pathname.startsWith("/master/clientes/")) {
    return "Cliente (Painel Master)";
  }

  if (pathname.startsWith("/psicologia/pacientes/")) {
    return "Paciente";
  }

  if (pathname.startsWith("/configuracoes/empresas/")) {
    return "Cadastro da empresa";
  }

  if (pathname === "/integracoes/google/retorno") {
    return "Integrações";
  }

  return undefined;
}
