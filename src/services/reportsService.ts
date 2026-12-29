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
  sale_id?: string | null;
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
  cost_center_id: string | null;
  profit_center_id: string | null;
  business_unit_id: string | null;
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
  /** Saldo de uma fatura paga em parte: as compras são as daquele pagamento */
  carried_from_settlement_id: string | null;
  carried_kind: "saldo" | "juros" | null;
  management_accounts: Relation<NamedRow>;
  suppliers: Relation<PartyRow>;
};

/** Serviço de uma venda do Caixa */
type SaleItemRow = {
  id: string;
  sale_id: string;
  description: string;
  total: number | string;
  management_account_id: string | null;
  category: string | null;
  management_accounts: Relation<NamedRow>;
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
    // Movimentação manual guarda o centro e a unidade nela mesma
    costCenterId: payable?.cost_center_id ?? transaction.cost_center_id ?? null,
    profitCenterId: receivable?.profit_center_id ?? transaction.profit_center_id ?? null,
    businessUnitId: entry?.business_unit_id ?? transaction.business_unit_id ?? null,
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

/** Compras de cada fatura paga, pelo pagamento da fatura (e das faturas de onde veio saldo). */
async function listInvoiceItems(
  settlementIds: string[],
  bySettlement = new Map<string, CardItemRow[]>()
): Promise<Map<string, CardItemRow[]>> {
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
        carried_from_settlement_id,
        carried_kind,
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

  const missing = new Set(
    settlementIds.flatMap(id => (bySettlement.get(id) ?? []).flatMap(item =>
      item.carried_kind === "saldo" && item.carried_from_settlement_id && !bySettlement.has(item.carried_from_settlement_id)
        ? [item.carried_from_settlement_id]
        : []
    ))
  );

  return missing.size > 0 ? listInvoiceItems([...missing], bySettlement) : bySettlement;
}

const cents = (value: number | string | null) => Math.round(Number(value || 0) * 100);

/**
 * Divide o valor pago (em centavos) entre as compras da fatura. Pagou tudo: cada uma com o
 * valor dela. Pagou uma parte: na proporção. O "saldo" de uma fatura anterior é dividido
 * entre as compras daquela fatura. A soma é sempre igual ao valor pago.
 */
function shareInvoice(
  amount: number,
  items: CardItemRow[],
  bySettlement: Map<string, CardItemRow[]>
): { item: CardItemRow; amount: number }[] | null {
  const total = items.reduce((sum, item) => sum + cents(item.value), 0);

  if (items.length === 0 || amount > total || items.some(item => cents(item.value) <= 0)) {
    return null;
  }

  // Divide pelo acumulado: os centavos de arredondamento nunca sobram nem faltam
  let weightSoFar = 0;
  let amountSoFar = 0;

  return items.flatMap(item => {
    weightSoFar += cents(item.value);
    const upTo = Math.round((amount * weightSoFar) / total);
    const share = upTo - amountSoFar;
    amountSoFar = upTo;

    if (share <= 0) {
      return [];
    }

    const origin = item.carried_kind === "saldo" && item.carried_from_settlement_id
      ? shareInvoice(share, bySettlement.get(item.carried_from_settlement_id) ?? [], bySettlement)
      : null;

    return origin ?? [{ item, amount: share }];
  });
}

/**
 * Abre o pagamento de uma fatura nas compras que ela tem, para os gastos do cartão
 * aparecerem por conta gerencial, centro, unidade e fornecedor. Data e conta continuam
 * as do pagamento. Se o valor pago passar da soma das compras, a fatura fica numa linha só.
 */
export function splitInvoicePayment(
  payment: ReportTransaction,
  items: CardItemRow[],
  bySettlement: Map<string, CardItemRow[]> = new Map()
): ReportTransaction[] {
  const shares = payment.type === "saida" ? shareInvoice(cents(payment.value), items, bySettlement) : null;

  if (!shares) {
    return [payment];
  }

  return shares.map(({ item, amount }) => {
    const account = first(item.management_accounts);
    const supplier = first(item.suppliers);
    const count = Number(item.installment_count || 1);
    const installment = count > 1 ? ` (${item.installment_index}/${count})` : "";

    return {
      ...payment,
      id: `${payment.id}:${item.id}`,
      description: `${item.description}${installment} · ${payment.description}`,
      value: amount / 100,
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

/** Serviços de cada venda do Caixa, pela venda. */
async function listSaleItems(saleIds: string[]): Promise<Map<string, SaleItemRow[]>> {
  const bySale = new Map<string, SaleItemRow[]>();
  const unique = [...new Set(saleIds)];
  const BATCH = 50;
  const batches: string[][] = [];

  for (let start = 0; start < unique.length; start += BATCH) {
    batches.push(unique.slice(start, start + BATCH));
  }

  const results = await Promise.all(batches.map(ids =>
    supabase
      .from("cash_sale_items")
      .select("id, sale_id, description, total, management_account_id, category, management_accounts ( id, name )")
      .in("sale_id", ids)
      .order("position", { ascending: true })
  ));

  for (const { data, error } of results) {
    if (error) {
      throw new Error(translateCompanyError(error.message));
    }

    for (const item of (data ?? []) as unknown as SaleItemRow[]) {
      const list = bySale.get(item.sale_id) ?? [];
      list.push(item);
      bySale.set(item.sale_id, list);
    }
  }

  return bySale;
}

/**
 * Venda com serviços de contas gerenciais diferentes: divide o recebimento entre
 * elas, na proporção do valor de cada uma. A soma continua igual ao que entrou.
 */
export function splitSaleReceipt(
  receipt: ReportTransaction,
  items: SaleItemRow[]
): ReportTransaction[] {
  const groups = new Map<string, SaleItemRow[]>();

  for (const item of items) {
    const key = item.management_account_id ?? `categoria:${item.category ?? ""}`;
    groups.set(key, [...(groups.get(key) ?? []), item]);
  }

  if (receipt.type !== "entrada" || groups.size < 2) {
    return [receipt];
  }

  const parts = [...groups.entries()].map(([key, rows]) => ({
    key,
    rows,
    weight: rows.reduce((sum, row) => sum + cents(row.total), 0)
  }));
  const weightTotal = parts.reduce((sum, part) => sum + part.weight, 0);

  if (weightTotal <= 0) {
    return [receipt];
  }

  // Divide pelo acumulado: os centavos de arredondamento nunca sobram nem faltam
  const value = cents(receipt.value);
  let weightSoFar = 0;
  let valueSoFar = 0;

  return parts.flatMap(part => {
    weightSoFar += part.weight;
    const upTo = Math.round((value * weightSoFar) / weightTotal);
    const share = upTo - valueSoFar;
    valueSoFar = upTo;

    if (share <= 0) {
      return [];
    }

    const row = part.rows[0];
    const account = first(row.management_accounts);

    return [{
      ...receipt,
      id: `${receipt.id}:${part.key}`,
      description: `${part.rows.map(item => item.description).join(", ")} · ${receipt.description}`,
      value: share / 100,
      managementAccountId: account?.id ?? row.management_account_id,
      managementAccountName: account?.name ?? (row.category?.trim() ? `${row.category.trim()} (categoria antiga)` : null)
    }];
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
      cost_center_id,
      profit_center_id,
      business_unit_id,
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
        sale_id,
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

  const [invoiceItems, saleItems] = await Promise.all([
    listInvoiceItems(
      rows.flatMap(row =>
        row.reference_type === "card_invoice" && row.reference_id ? [row.reference_id] : []
      )
    ),
    listSaleItems(
      rows.flatMap(row => first(row.receivables)?.sale_id ?? [])
    )
  ]);

  const transactions = rows.flatMap(row => {
    const transaction = normalizeTransaction(row);
    const items = row.reference_type === "card_invoice" && row.reference_id
      ? invoiceItems.get(row.reference_id)
      : undefined;

    if (items) {
      return splitInvoicePayment(transaction, items, invoiceItems);
    }

    const sold = saleItems.get(first(row.receivables)?.sale_id ?? "");

    return sold ? splitSaleReceipt(transaction, sold) : [transaction];
  });

  return {
    summary: summarizeTransactions(transactions),
    transactions
  };
}
