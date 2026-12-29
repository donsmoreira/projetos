import { supabase } from "./supabase";
import { listCreditCards } from "./creditCardsService";
import { formatAccountBank } from "../utils/bank";
import type { ForecastEntry } from "../utils/cashForecast";
import { todayISO } from "../utils/entryFilters";

import type {
  BankAccountItem,
  DashboardData,
  FinancialSummary,
  OverdueInfo,
  PayableItem,
  ReceivableItem
} from "../pages/Dashboard/dashboardTypes";

type SupplierRelation =
  | {
      id: string;
      name: string;
    }
  | {
      id: string;
      name: string;
    }[]
  | null;

type ClientRelation =
  | {
      id: string;
      name: string;
    }
  | {
      id: string;
      name: string;
    }[]
  | null;

type PayableRow = {
  id: string;
  description: string;
  original_value: number | string | null;
  interest: number | string | null;
  penalty: number | string | null;
  due_date: string;
  suppliers: SupplierRelation;
};

type ReceivableRow = {
  id: string;
  description: string;
  original_value: number | string | null;
  interest: number | string | null;
  penalty: number | string | null;
  due_date: string;
  clients: ClientRelation;
};

type BankAccountRow = {
  id: string;
  name: string;
  bank: string | null;
  agency: string | null;
  account_number: string | null;
  account_type?: string | null;
  initial_balance: number | string | null;
};

type BankTransactionRow = {
  id: string;
  bank_account_id: string;
  transaction_date: string;
  transaction_type: string;
  value: number | string | null;
};

const PAGE = 1000;

/** O Supabase devolve no máximo 1.000 linhas por vez: busca em partes até o fim. */
async function loadAll<T>(
  errorLabel: string,
  loadPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];

  for (;;) {
    const { data, error } = await loadPage(rows.length, rows.length + PAGE - 1);

    if (error) {
      throw new Error(`${errorLabel}: ${error.message}`);
    }

    const page = (data ?? []) as T[];
    rows.push(...page);

    if (page.length < PAGE) {
      return rows;
    }
  }
}



function numberValue(value: number | string | null | undefined) {
  return Number(value || 0);
}

function calculateEntryValue(entry: {
  original_value: number | string | null;
  interest: number | string | null;
  penalty: number | string | null;
}) {
  return (
    numberValue(entry.original_value) +
    numberValue(entry.interest) +
    numberValue(entry.penalty)
  );
}

function getRelationName(
  relation: SupplierRelation | ClientRelation,
  fallback: string
) {
  if (!relation) {
    return fallback;
  }

  if (Array.isArray(relation)) {
    return relation[0]?.name || fallback;
  }

  return relation.name || fallback;
}

async function getPendingPayables() {
  return loadAll<PayableRow>("Erro ao carregar contas a pagar", (from, to) => supabase
    .from("payables")
    .select(`
      id,
      description,
      original_value,
      interest,
      penalty,
      due_date,
      suppliers (
        id,
        name
      )
    `)
    .eq("status", "pendente")
    .order("due_date", {
      ascending: true
    })
    .order("id")
    .range(from, to));
}

async function getPendingReceivables() {
  return loadAll<ReceivableRow>("Erro ao carregar contas a receber", (from, to) => supabase
    .from("receivables")
    .select(`
      id,
      description,
      original_value,
      interest,
      penalty,
      due_date,
      clients (
        id,
        name
      )
    `)
    .eq("status", "pendente")
    .order("due_date", {
      ascending: true
    })
    .order("id")
    .range(from, to));
}

async function getBankAccounts() {
  const { data, error } = await supabase
    .from("bank_accounts")
    .select(`
      id,
      name,
      bank,
      agency,
      account_number,
      account_type,
      initial_balance
    `)
    .order("name", {
      ascending: true
    });

  if (error) {
    throw new Error(
      `Erro ao carregar contas bancárias: ${error.message}`
    );
  }

  return (data ?? []) as BankAccountRow[];
}

async function getBankTransactions() {
  return loadAll<BankTransactionRow>("Erro ao carregar movimentações bancárias", (from, to) => supabase
    .from("bank_transactions")
    .select(`
      id,
      bank_account_id,
      transaction_date,
      transaction_type,
      value
    `)
    .order("id")
    .range(from, to));
}



function buildBankAccounts(
  accounts: BankAccountRow[],
  transactions: BankTransactionRow[]
): BankAccountItem[] {
  return accounts.map(account => {
    const transactionBalance = transactions
      .filter(
        transaction =>
          transaction.bank_account_id === account.id
      )
      .reduce(
        (total, transaction) =>
          total + numberValue(transaction.value),
        0
      );

    return {
      id: account.id,
      account: account.account_type === "caixa"
        ? "Dinheiro físico"
        : [
          account.agency?.trim()
            ? `Ag. ${account.agency.trim()}`
            : "",
          account.account_number?.trim()
            ? `Conta ${account.account_number.trim()}`
            : ""
        ]
          .filter(Boolean)
          .join(" · ") || "—",
      bank: formatAccountBank(account) || "—",
      balance:
        numberValue(account.initial_balance) +
        transactionBalance
    };
  });
}

function getOverdue(entries: (PayableRow | ReceivableRow)[], today: string): OverdueInfo {
  const overdue = entries.filter(entry => entry.due_date < today);

  return {
    count: overdue.length,
    total: overdue.reduce((sum, entry) => sum + Math.round(calculateEntryValue(entry) * 100), 0) / 100,
    // A lista já vem em ordem de vencimento
    oldestDate: overdue[0]?.due_date ?? ""
  };
}

/** Saldo de hoje (igual ao do Dashboard) e as contas em aberto, para o fluxo de caixa projetado. */
export async function getForecastData(): Promise<{ balance: number; entries: ForecastEntry[] }> {
  const [payables, receivables, accountRows, transactions] = await Promise.all([
    getPendingPayables(),
    getPendingReceivables(),
    getBankAccounts(),
    getBankTransactions()
  ]);

  const cents = buildBankAccounts(accountRows, transactions)
    .reduce((sum, account) => sum + Math.round(account.balance * 100), 0);

  return {
    balance: cents / 100,
    entries: [
      ...receivables.map(entry => ({
        id: entry.id,
        kind: "receber" as const,
        party: getRelationName(entry.clients, "Cliente não informado"),
        description: entry.description,
        dueDate: entry.due_date,
        value: calculateEntryValue(entry)
      })),
      ...payables.map(entry => ({
        id: entry.id,
        kind: "pagar" as const,
        party: getRelationName(entry.suppliers, "Fornecedor não informado"),
        description: entry.description,
        dueDate: entry.due_date,
        value: calculateEntryValue(entry)
      }))
    ]
  };
}

export async function getDashboardData(): Promise<DashboardData> {
  const [
  payables,
  receivables,
  bankAccountRows,
  bankTransactions,
  creditCards
] = await Promise.all([
  getPendingPayables(),
  getPendingReceivables(),
  getBankAccounts(),
  getBankTransactions(),
  listCreditCards()
]);

  const totalCardUsage = creditCards.reduce(
    (total, card) =>
      total + card.used_limit,
    0
  );

  const totalPayables = payables.reduce(
    (total, payable) =>
      total + calculateEntryValue(payable),
    0
  );

  const totalReceivables = receivables.reduce(
    (total, receivable) =>
      total + calculateEntryValue(receivable),
    0
  );

  const bankAccounts = buildBankAccounts(
    bankAccountRows,
    bankTransactions
  );

  const totalBankBalance = bankAccounts.reduce(
  (total, account) =>
    total + account.balance,
  0
);

const summary: FinancialSummary[] = [
  {
    label: "Total a pagar",
    value: totalPayables,
    variant: "payable"
  },
  {
    label: "Total a receber",
    value: totalReceivables,
    variant: "receivable"
  },
  {
    label: "Saldo em contas",
    value: totalBankBalance,
    variant: "neutral"
  },
  {
    label: "Limite utilizado em cartões",
    value: totalCardUsage,
    variant: "payable"
  }
];

  // As vencidas ficam no aviso do topo; aqui, só o que ainda vai vencer (hoje incluído)
  const today = todayISO();

  const upcomingPayables: PayableItem[] = payables
    .filter(payable => payable.due_date >= today)
    .slice(0, 6)
    .map(payable => ({
      id: payable.id,
      supplier: getRelationName(
        payable.suppliers,
        "Fornecedor não informado"
      ),
      description: payable.description,
      dueDate: payable.due_date,
      value: calculateEntryValue(payable)
    }));

  const upcomingReceivables: ReceivableItem[] =
    receivables
      .filter(receivable => receivable.due_date >= today)
      .slice(0, 6)
      .map(receivable => ({
        id: receivable.id,
        client: getRelationName(
          receivable.clients,
          "Cliente não informado"
        ),
        description: receivable.description,
        dueDate: receivable.due_date,
        value: calculateEntryValue(receivable)
      }));

  return {
    summary,
    overduePayables: getOverdue(payables, today),
    overdueReceivables: getOverdue(receivables, today),
    movements: bankTransactions.map(transaction => ({
      accountId: transaction.bank_account_id,
      date: transaction.transaction_date,
      value: numberValue(transaction.value),
      transactionType: transaction.transaction_type
    })),
    upcomingPayables,
    upcomingReceivables,
    bankAccounts
  };
}