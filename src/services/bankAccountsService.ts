import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";
import { fetchAll } from "./fetchAll";
import { getAuthenticatedUser } from "./auth";

import type {
  AccountKind,
  AccountWithBalance,
  BankAccount,
  BankAccountFormData,
  BankTransaction
} from "../types/bankAccount";

function normalizeAccount(
  account: Record<string, unknown>
): BankAccount {
  return {
    ...account,
    account_type:
      account.account_type === "caixa"
        ? "caixa"
        : "banco",
    cash_role:
      account.cash_role === "retaguarda"
        ? "retaguarda"
        : "operacao",
    initial_balance: Number(account.initial_balance || 0),
    overdraft_limit: Number(account.overdraft_limit || 0),
    bank_balance:
      account.bank_balance === null || account.bank_balance === undefined
        ? null
        : Number(account.bank_balance)
  } as BankAccount;
}

/**
 * Lista as contas. Sem "kind", traz bancos e caixas juntos
 * (usado nas telas de pagamento e recebimento).
 */
export async function listBankAccounts(
  kind?: AccountKind
): Promise<BankAccount[]> {
  const { data, error } = await supabase
    .from("bank_accounts")
    .select("*")
    .order("name", {
      ascending: true
    });

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  const accounts = (data ?? []).map(normalizeAccount);

  return kind
    ? accounts.filter(account => account.account_type === kind)
    : accounts;
}

/**
 * Contas com o saldo atual (saldo inicial + movimentações).
 */
export async function listAccountsWithBalance(
  kind?: AccountKind
): Promise<AccountWithBalance[]> {
  const [accounts, transactions] = await Promise.all([
    listBankAccounts(kind),
    fetchAll<{ bank_account_id: string; value: number | string | null }>((from, to) => supabase
      .from("bank_transactions")
      .select("bank_account_id, value")
      .order("id")
      .range(from, to))
  ]);

  const totals = new Map<string, { sum: number; count: number }>();

  for (const row of transactions) {
    const current = totals.get(row.bank_account_id) ?? { sum: 0, count: 0 };
    current.sum += Number(row.value || 0);
    current.count += 1;
    totals.set(row.bank_account_id, current);
  }

  return accounts.map(account => {
    const total = totals.get(account.id);

    return {
      ...account,
      balance:
        Math.round(
          (account.initial_balance + (total?.sum ?? 0)) * 100
        ) / 100,
      transactionCount: total?.count ?? 0
    };
  });
}

export async function createBankAccount(
  account: BankAccountFormData
): Promise<BankAccount> {
  const user = await getAuthenticatedUser();
  const accountType = account.accountType ?? "banco";

  const { data, error } = await supabase
    .from("bank_accounts")
    .insert({
      user_id: user.id,
      account_type: accountType,
      cash_role: account.cashRole ?? "operacao",
      name: account.name,
      bank: account.bank || null,
      agency: account.agency || null,
      account_number: account.accountNumber || null,
      initial_balance: account.initialBalance,
      overdraft_limit:
        accountType === "caixa"
          ? 0
          : account.overdraftLimit
    })
    .select()
    .single();

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return normalizeAccount(data);
}

export async function updateBankAccount(
  id: string,
  account: BankAccountFormData
): Promise<BankAccount> {
  const { data, error } = await supabase
    .from("bank_accounts")
    .update({
      ...(account.cashRole ? { cash_role: account.cashRole } : {}),
      name: account.name,
      bank: account.bank || null,
      agency: account.agency || null,
      account_number: account.accountNumber || null,
      initial_balance: account.initialBalance,
      overdraft_limit:
        account.accountType === "caixa"
          ? 0
          : account.overdraftLimit,
      updated_at: new Date().toISOString()
    })
    .eq("id", id)
    .select()
    .single();

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return normalizeAccount(data);
}

export async function deleteBankAccount(
  id: string
): Promise<void> {
  const { error } = await supabase
    .from("bank_accounts")
    .delete()
    .eq("id", id);

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}

export async function listBankTransactions(
  accountId: string
): Promise<BankTransaction[]> {
  const rows = await fetchAll<BankTransaction>((from, to) => supabase
    .from("bank_transactions")
    .select("*")
    .eq("bank_account_id", accountId)
    .order("transaction_date", {
      ascending: true
    })
    .order("created_at", {
      ascending: true
    })
    .order("id")
    .range(from, to));

  return rows.map(transaction => ({
    ...transaction,
    value: Number(transaction.value || 0)
  }));
}

/**
 * Entrada ou saída avulsa (valor positivo = entrada, negativo = saída).
 */
export async function createBankTransaction(
  transaction: {
    bankAccountId: string;
    date: string;
    description: string;
    value: number;
    /** Opcional: centro de custos (saída) ou de lucros (entrada) */
    centerId?: string;
    /** Opcional */
    businessUnitId?: string;
  }
): Promise<BankTransaction> {
  const user = await getAuthenticatedUser();

  const { data, error } = await supabase
    .from("bank_transactions")
    .insert({
      user_id: user.id,
      bank_account_id: transaction.bankAccountId,
      transaction_date: transaction.date,
      description: transaction.description,
      value: transaction.value,
      transaction_type: "manual",
      reference_type: null,
      reference_id: null,
      ...(transaction.centerId
        ? { [transaction.value < 0 ? "cost_center_id" : "profit_center_id"]: transaction.centerId }
        : {}),
      ...(transaction.businessUnitId ? { business_unit_id: transaction.businessUnitId } : {})
    })
    .select()
    .single();

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  return {
    ...data,
    value: Number(data.value || 0)
  } as BankTransaction;
}

export async function deleteBankTransaction(
  id: string
): Promise<void> {
  const { error } = await supabase
    .from("bank_transactions")
    .delete()
    .eq("id", id)
    .eq("transaction_type", "manual");

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}

/**
 * Transferência entre duas contas (ex.: saque do banco para o caixa).
 * As duas movimentações são gravadas juntas no banco de dados.
 */
export async function transferBetweenAccounts(
  transfer: {
    fromAccountId: string;
    toAccountId: string;
    date: string;
    value: number;
    description: string;
    /** Nº do documento (opcional) */
    documentNumber?: string;
  }
): Promise<void> {
  const document = transfer.documentNumber?.trim();

  const { error } = await supabase.rpc(
    "transfer_between_accounts",
    {
      p_from_account: transfer.fromAccountId,
      p_to_account: transfer.toAccountId,
      p_date: transfer.date,
      p_value: transfer.value,
      p_description: transfer.description,
      // Só manda quando tem número: a tela do Caixa continua igual
      ...(document ? { p_document: document } : {})
    }
  );

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}

export interface MovementFilters {
  startDate: string;
  endDate: string;
  /** Contas a buscar (vazio = todas) */
  accountIds: string[];
  /** Origem: manual, transfer, payable_payment... (vazio = todas) */
  type: string;
}

/** Máximo de linhas do Movimento Financeiro (a tela avisa quando chega nele). */
export const MAX_MOVEMENTS = 5000;

/**
 * Movimento financeiro: entradas e saídas de bancos e caixas no período.
 */
export async function listMovements(
  filters: MovementFilters
): Promise<BankTransaction[]> {
  const rows = await fetchAll<BankTransaction>((from, to) => {
    let query = supabase
      .from("bank_transactions")
      .select("*")
      .gte("transaction_date", filters.startDate)
      .lte("transaction_date", filters.endDate);

    if (filters.accountIds.length > 0) {
      query = query.in("bank_account_id", filters.accountIds);
    }

    if (filters.type) {
      query = query.eq("transaction_type", filters.type);
    }

    return query
      .order("transaction_date", { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, to);
  }, { limit: MAX_MOVEMENTS });

  return rows.map(row => ({
    ...row,
    value: Number(row.value || 0)
  }));
}

export interface MovementOrigin {
  /** Fornecedor ou cliente da conta paga/recebida */
  party: string;
  /** Conta gerencial (caminho em texto) */
  category: string;
}

/**
 * Para cada pagamento/recebimento da lista: o fornecedor/cliente e a conta
 * gerencial da conta a pagar/receber de origem (chave = reference_id).
 */
export async function listMovementOrigins(
  movements: BankTransaction[]
): Promise<Map<string, MovementOrigin>> {
  const result = new Map<string, MovementOrigin>();

  const idsOf = (type: string) => [
    ...new Set(
      movements
        .filter(row => row.reference_type === type && row.reference_id)
        .map(row => row.reference_id as string)
    )
  ];

  // Em pedaços, para o endereço da consulta não ficar grande demais
  async function fetchIn(table: "payables" | "receivables", ids: string[]) {
    const partyTable = table === "payables" ? "suppliers" : "clients";

    for (let start = 0; start < ids.length; start += 150) {
      const { data, error } = await supabase
        .from(table)
        .select(`id, category, ${partyTable} (name)`)
        .in("id", ids.slice(start, start + 150));

      if (error) {
        throw new Error(translateCompanyError(error.message));
      }

      for (const row of (data ?? []) as Record<string, unknown>[]) {
        const party = row[partyTable] as { name?: string } | null;

        result.set(String(row.id), {
          party: party?.name ?? "",
          category: String(row.category ?? "")
        });
      }
    }
  }

  await Promise.all([
    fetchIn("payables", idsOf("payable")),
    fetchIn("receivables", idsOf("receivable"))
  ]);

  return result;
}

/**
 * Desfaz uma transferência apagando as duas pernas dela.
 */
export async function deleteTransfer(
  transferId: string
): Promise<void> {
  const { error } = await supabase
    .from("bank_transactions")
    .delete()
    .eq("reference_id", transferId)
    .eq("transaction_type", "transfer");

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}
