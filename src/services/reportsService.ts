import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";
import { formatAccountBank } from "../utils/bank";
import { summarizeTransactions } from "../utils/reportCharts";

import type {
  FinancialReportData,
  ReportFiltersData,
  ReportTransaction,
  ReportTransactionType
} from "../types/report";

type Relation<T> = T | T[] | null;

type BankAccountRow = {
  id: string;
  name: string;
  bank: string | null;
  account_type: string | null;
};

type NamedRow = {
  id: string;
  name: string;
};

type PartyRow = NamedRow & {
  city: string | null;
  state: string | null;
};

type EntryRow = {
  id: string;
  description: string | null;
  installment_group_id: string | null;
  management_account_id: string | null;
  cost_center_id?: string | null;
  profit_center_id?: string | null;
  business_unit_id: string | null;
  category: string | null;
  management_accounts: Relation<NamedRow>;
  suppliers?: Relation<PartyRow>;
  clients?: Relation<PartyRow>;
};

type BankTransactionRow = {
  id: string;
  bank_account_id: string | null;
  transaction_date: string;
  description: string;
  value: number | string | null;
  transaction_type: string;
  reference_type: string | null;
  reference_id: string | null;
  bank_accounts: Relation<BankAccountRow>;
  payables: Relation<EntryRow>;
  receivables: Relation<EntryRow>;
};

/** Parcela de compra do cartão que está numa fatura paga */
type CardItemRow = {
  id: string;
  settlement_id: string;
  description: string;
  value: number | string | null;
  installment_group_id: string | null;
  installment_index: number | null;
  installment_count: number | null;
  management_account_id: string | null;
  cost_center_id: string | null;
  business_unit_id: string | null;
  management_accounts: Relation<NamedRow>;
  suppliers: Relation<PartyRow>;
};

function first<T>(relation: Relation<T> | undefined): T | null {
  if (!relation) {
    return null;
  }

  return Array.isArray(relation)
    ? relation[0] ?? null
    : relation;
}

function getTransactionType(
  value: number
): ReportTransactionType {
  return value >= 0
    ? "entrada"
    : "saida";
}

/**
 * Tira o número da parcela do nome: "INTERNET (2/5)" → "INTERNET".
 */
export function stripInstallment(description: string): string {
  return description
    .replace(/\s*\((?:parcela\s*)?\d+\s*\/\s*\d+\)\s*$/i, "")
    .trim();
}

function normalizeTransaction(
  transaction: BankTransactionRow
): ReportTransaction {
  const value = Number(transaction.value || 0);
  const account = first(transaction.bank_accounts);
  const payable = first(transaction.payables);
  const receivable = first(transaction.receivables);
  const entry = payable ?? receivable;
  const managementAccount = entry ? first(entry.management_accounts) : null;
  const supplier = payable ? first(payable.suppliers) : null;
  const client = receivable ? first(receivable.clients) : null;

  return {
    id: transaction.id,
    date: transaction.transaction_date,
    description: transaction.description,
    accountId: account?.id ?? transaction.bank_account_id ?? null,
    accountName: formatAccountBank(account) || "Conta não informada",
    // O banco já aparece em accountName ("748 - SICREDI")
    accountBank: null,
    type: getTransactionType(value),
    value: Math.abs(value),
    transactionType: transaction.transaction_type,
    referenceType: transaction.reference_type,
    isTransfer: transaction.transaction_type === "transfer",
    managementAccountId:
      managementAccount?.id ?? entry?.management_account_id ?? null,
    // Lançamentos de antes das contas gerenciais só têm a categoria em texto
    managementAccountName:
      managementAccount?.name ??
      (entry?.category?.trim() ? `${entry.category.trim()} (categoria antiga)` : null),
    costCenterId: payable?.cost_center_id ?? null,
    profitCenterId: receivable?.profit_center_id ?? null,
    businessUnitId: entry?.business_unit_id ?? null,
    counterpartyKey:
      supplier ? `fornecedor:${supplier.id}` : client ? `cliente:${client.id}` : null,
    counterpartyName:
      supplier?.name ?? client?.name ?? null,
    counterpartyCity:
      supplier?.city ?? client?.city ?? null,
    counterpartyState:
      supplier?.state ?? client?.state ?? null,
    entryKey:
      entry ? `${payable ? "pagar" : "receber"}:${entry.installment_group_id ?? entry.id}` : null,
    entryName:
      entry?.description ? stripInstallment(entry.description) : null
  };
}

/** Compras de cada fatura paga, pelo pagamento da fatura. */
async function listInvoiceItems(settlementIds: string[]): Promise<Map<string, CardItemRow[]>> {
  const bySettlement = new Map<string, CardItemRow[]>();
  const BATCH = 10;
  const batches: string[][] = [];

  for (let start = 0; start < settlementIds.length; start += BATCH) {
    batches.push(settlementIds.slice(start, start + BATCH));
  }

  const results = await Promise.all(batches.map(ids =>
    supabase
      .from("card_transactions")
      .select(`
        id,
        settlement_id,
        description,
        value,
        installment_group_id,
        installment_index,
        installment_count,
        management_account_id,
        cost_center_id,
        business_unit_id,
        management_accounts ( id, name ),
        suppliers ( id, name, city, state )
      `)
      .in("settlement_id", ids)
      .order("transaction_date", { ascending: false })
  ));

  for (const { data, error } of results) {
    if (error) {
      throw new Error(translateCompanyError(error.message));
    }

    for (const item of (data ?? []) as unknown as CardItemRow[]) {
      const list = bySettlement.get(item.settlement_id) ?? [];
      list.push(item);
      bySettlement.set(item.settlement_id, list);
    }
  }

  return bySettlement;
}

/**
 * Abre o pagamento de uma fatura nas compras que ela tem, para os gastos do cartão
 * aparecerem por conta gerencial, centro, unidade e fornecedor. Data e conta continuam
 * as do pagamento. Se a soma não bater com o valor pago, a fatura fica numa linha só.
 */
export function splitInvoicePayment(
  payment: ReportTransaction,
  items: CardItemRow[]
): ReportTransaction[] {
  const cents = (value: number | string | null) => Math.round(Number(value || 0) * 100);
  const total = items.reduce((sum, item) => sum + cents(item.value), 0);

  if (
    payment.type !== "saida" ||
    items.length === 0 ||
    total !== cents(payment.value) ||
    items.some(item => cents(item.value) <= 0)
  ) {
    return [payment];
  }

  return items.map(item => {
    const account = first(item.management_accounts);
    const supplier = first(item.suppliers);
    const count = Number(item.installment_count || 1);
    const installment = count > 1 ? ` (${item.installment_index}/${count})` : "";

    return {
      ...payment,
      id: `${payment.id}:${item.id}`,
      description: `${item.description}${installment} · ${payment.description}`,
      value: cents(item.value) / 100,
      managementAccountId: account?.id ?? item.management_account_id,
      managementAccountName: account?.name ?? null,
      costCenterId: item.cost_center_id,
      businessUnitId: item.business_unit_id,
      counterpartyKey: supplier ? `fornecedor:${supplier.id}` : null,
      counterpartyName: supplier?.name ?? null,
      counterpartyCity: supplier?.city ?? null,
      counterpartyState: supplier?.state ?? null,
      entryKey: `cartao:${item.installment_group_id ?? item.id}`,
      entryName: item.description
    };
  });
}

export async function getFinancialReport(
  filters: ReportFiltersData
): Promise<FinancialReportData> {
  // As relações com payables/receivables são indicadas pelo nome da chave,
  // porque as duas tabelas também apontam de volta para bank_transactions.
  let query = supabase
    .from("bank_transactions")
    .select(`
      id,
      bank_account_id,
      transaction_date,
      description,
      value,
      transaction_type,
      reference_type,
      reference_id,
      bank_accounts (
        id,
        name,
        bank,
        account_type
      ),
      payables!bank_transactions_payable_id_fkey (
        id,
        description,
        installment_group_id,
        management_account_id,
        cost_center_id,
        business_unit_id,
        category,
        management_accounts ( id, name ),
        suppliers ( id, name, city, state )
      ),
      receivables!bank_transactions_receivable_id_fkey (
        id,
        description,
        installment_group_id,
        management_account_id,
        profit_center_id,
        business_unit_id,
        category,
        management_accounts ( id, name ),
        clients ( id, name, city, state )
      )
    `)
    .gte("transaction_date", filters.startDate)
    .lte("transaction_date", filters.endDate)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (filters.transactionType === "entrada") {
    query = query.gte("value", 0);
  }

  if (filters.transactionType === "saida") {
    query = query.lt("value", 0);
  }

  const { data, error } = await query;

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }

  const rows = (data ?? []) as unknown as BankTransactionRow[];

  const invoiceItems = await listInvoiceItems(
    rows.flatMap(row =>
      row.reference_type === "card_invoice" && row.reference_id ? [row.reference_id] : []
    )
  );

  const transactions = rows.flatMap(row => {
    const transaction = normalizeTransaction(row);
    const items = row.reference_type === "card_invoice" && row.reference_id
      ? invoiceItems.get(row.reference_id)
      : undefined;

    return items ? splitInvoicePayment(transaction, items) : [transaction];
  });

  return {
    summary: summarizeTransactions(transactions),
    transactions
  };
}
