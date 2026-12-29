/**
 * Quadro "Saúde financeira" do Dashboard: um apanhado de tudo que entrou e saiu.
 * Transferências entre contas da própria empresa não contam (o dinheiro só muda de lugar).
 */

export type HealthMovement = {
  accountId: string;
  date: string;
  value: number;
  transactionType: string;
};

export type HealthView = "geral" | "tipo" | "banco";

export type HealthPeriod = "mes" | "3meses" | "12meses";

export type HealthRow = {
  key: string;
  name: string;
  /** Agência e conta, quando a linha é um banco */
  detail?: string;
  income: number;
  expense: number;
  /** Tamanho da fatia: tudo que passou por ali (entrou + saiu) */
  total: number;
  percent: number;
};

export type HealthAccount = {
  id: string;
  name: string;
  detail: string;
};

const TYPE_LABELS: Record<string, string> = {
  receivable_receipt: "Recebimentos",
  payable_payment: "Pagamentos",
  card_settlement: "Faturas de cartão",
  manual: "Lançamentos manuais",
  cash_adjustment: "Quebra de caixa"
};

const OTHERS_KEY = "outros";

const cents = (value: number) => Math.round(value * 100);

/** Primeiro dia do período: o mês atual e os anteriores que completam a quantidade */
export function getHealthPeriod(period: HealthPeriod, today: string) {
  const back = period === "mes" ? 0 : period === "3meses" ? 2 : 11;
  const start = new Date(Date.UTC(+today.slice(0, 4), +today.slice(5, 7) - 1 - back, 1));

  return { startDate: start.toISOString().slice(0, 10), endDate: today };
}

export function filterHealthMovements(
  movements: HealthMovement[],
  startDate: string,
  endDate: string
) {
  return movements.filter(item =>
    item.transactionType !== "transfer" &&
    item.date >= startDate &&
    item.date <= endDate
  );
}

export function sumHealth(movements: HealthMovement[]) {
  let income = 0;
  let expense = 0;

  for (const item of movements) {
    const value = cents(item.value);

    if (value >= 0) {
      income += value;
    } else {
      expense -= value;
    }
  }

  return { income: income / 100, expense: expense / 100, balance: (income - expense) / 100 };
}

/** Linhas do quadro (e fatias da pizza), da maior para a menor. Passou do limite, vira "Outros". */
export function buildHealthRows(
  movements: HealthMovement[],
  view: HealthView,
  accounts: HealthAccount[],
  maxRows = 8
): HealthRow[] {
  const accountsById = new Map(accounts.map(account => [account.id, account]));
  const groups = new Map<string, { name: string; detail?: string; income: number; expense: number }>();

  // Todo banco aparece, mesmo sem movimentação no período (a linha mostra o saldo)
  if (view === "banco") {
    for (const account of accounts) {
      groups.set(account.id, { name: account.name, detail: account.detail, income: 0, expense: 0 });
    }
  }

  for (const item of movements) {
    const value = cents(item.value);
    let key: string;
    let name: string;

    if (view === "geral") {
      key = value >= 0 ? "entrada" : "saida";
      name = value >= 0 ? "Entrou" : "Saiu";
    } else if (view === "tipo") {
      key = item.transactionType;
      name = TYPE_LABELS[item.transactionType] ?? "Outras movimentações";
    } else {
      key = item.accountId;
      name = accountsById.get(item.accountId)?.name ?? "Conta não informada";
    }

    const group = groups.get(key) ?? { name, income: 0, expense: 0 };

    if (value >= 0) {
      group.income += value;
    } else {
      group.expense -= value;
    }

    groups.set(key, group);
  }

  const all = [...groups.entries()].map(([key, group]) => ({ key, ...group, total: group.income + group.expense }));

  all.sort((a, b) =>
    view === "geral"
      ? a.key.localeCompare(b.key)
      : b.total - a.total || a.name.localeCompare(b.name, "pt-BR")
  );

  const sum = all.reduce((total, row) => total + row.total, 0);
  let rows = all;

  // Bancos nunca são juntados: cada um tem o próprio saldo na lista
  if (view === "tipo" && all.length > maxRows) {
    const rest = all.slice(maxRows - 1);

    rows = [
      ...all.slice(0, maxRows - 1),
      {
        key: OTHERS_KEY,
        name: `Outros (${rest.length})`,
        income: rest.reduce((total, row) => total + row.income, 0),
        expense: rest.reduce((total, row) => total + row.expense, 0),
        total: rest.reduce((total, row) => total + row.total, 0)
      }
    ];
  }

  return rows.map(row => ({
    ...row,
    income: row.income / 100,
    expense: row.expense / 100,
    total: row.total / 100,
    percent: sum > 0 ? Math.round((row.total / sum) * 1000) / 10 : 0
  }));
}
