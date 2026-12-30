import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";
import { fetchAll } from "./fetchAll";

import type { CardPurchaseRow, CardSettlementRow } from "../utils/cardInvoices";

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

type Named = { name: string } | { name: string }[] | null;

/** Como a compra vem do banco (com a conta gerencial e o fornecedor ligados) */
type PurchaseRow = Omit<CardPurchaseRow, "management_account_name" | "supplier_name"> & {
  management_accounts: Named;
  suppliers: Named;
};

/** Todas as parcelas de compras de um cartão. */
export async function listCardPurchases(cardId: string): Promise<CardPurchaseRow[]> {
  const rows = await fetchAll<PurchaseRow>((from, to) => supabase
    .from("card_transactions")
    .select("id, transaction_date, description, value, settled, installment_group_id, installment_index, installment_count, invoice_month, purchase_total, settlement_id, management_account_id, cost_center_id, business_unit_id, supplier_id, document_number, carried_kind, management_accounts (name), suppliers (name)")
    .eq("card_id", cardId)
    .order("transaction_date", { ascending: false })
    .order("id")
    .range(from, to));

  return rows.map(row => {
    const account = Array.isArray(row.management_accounts) ? row.management_accounts[0] : row.management_accounts;
    const supplier = Array.isArray(row.suppliers) ? row.suppliers[0] : row.suppliers;

    return {
      id: row.id,
      transaction_date: row.transaction_date,
      description: row.description,
      value: Number(row.value || 0),
      settled: Boolean(row.settled),
      installment_group_id: row.installment_group_id,
      installment_index: Number(row.installment_index || 1),
      installment_count: Number(row.installment_count || 1),
      invoice_month: row.invoice_month,
      purchase_total: row.purchase_total === null ? null : Number(row.purchase_total),
      settlement_id: row.settlement_id,
      management_account_id: row.management_account_id,
      management_account_name: account?.name ?? null,
      cost_center_id: row.cost_center_id,
      business_unit_id: row.business_unit_id,
      supplier_id: row.supplier_id,
      supplier_name: supplier?.name ?? null,
      document_number: row.document_number,
      carried_kind: row.carried_kind
    };
  });
}

/** Pagamentos de fatura de um cartão. */
export async function listCardSettlements(cardId: string): Promise<CardSettlementRow[]> {
  const rows = await fetchAll<CardSettlementRow>((from, to) => supabase
    .from("card_settlements")
    .select("id, settlement_date, value, invoice_month, bank_account_id, notes, carried_value, carried_to_month")
    .eq("card_id", cardId)
    .order("settlement_date", { ascending: false })
    .order("id")
    .range(from, to));

  return rows.map(row => ({
    ...row,
    value: Number(row.value || 0),
    carried_value: Number(row.carried_value || 0)
  }));
}

export interface CardPurchaseData {
  date: string;
  description: string;
  total: number;
  installments: number;
  managementAccountId: string | null;
  costCenterId: string | null;
  businessUnitId: string | null;
  supplierId: string | null;
  documentNumber: string;
}

function purchaseParams(data: CardPurchaseData) {
  return {
    p_date: data.date,
    p_description: data.description.trim(),
    p_total: data.total,
    p_installments: data.installments,
    p_management_account_id: data.managementAccountId || null,
    p_cost_center_id: data.costCenterId || null,
    p_business_unit_id: data.businessUnitId || null,
    p_supplier_id: data.supplierId || null,
    p_document_number: data.documentNumber.trim() || null
  };
}

/** Lança a compra: o banco divide nas parcelas e coloca cada uma na fatura certa. */
export async function createCardPurchase(cardId: string, data: CardPurchaseData): Promise<void> {
  const { error } = await supabase.rpc("create_card_purchase", { p_card_id: cardId, ...purchaseParams(data) });

  if (error) {
    fail(error);
  }
}

/** Altera a compra inteira (todas as parcelas). */
export async function updateCardPurchase(groupId: string, data: CardPurchaseData): Promise<void> {
  const { error } = await supabase.rpc("update_card_purchase", { p_group_id: groupId, ...purchaseParams(data) });

  if (error) {
    fail(error);
  }
}

/** Exclui a compra inteira (todas as parcelas). */
export async function deleteCardPurchase(groupId: string): Promise<void> {
  const { error } = await supabase.rpc("delete_card_purchase", { p_group_id: groupId });

  if (error) {
    fail(error);
  }
}

/** Paga a fatura pela conta ou caixa. Pagando só uma parte, o resto vai para a próxima fatura. */
export async function payCardInvoice(data: {
  cardId: string;
  invoiceMonth: string;
  accountId: string;
  date: string;
  notes: string;
  amount: number;
  /** Juros cobrados pelo banco sobre o que faltou */
  charges: number;
}): Promise<void> {
  const { error } = await supabase.rpc("pay_card_invoice", {
    p_card_id: data.cardId,
    p_invoice_month: data.invoiceMonth,
    p_account_id: data.accountId,
    p_date: data.date,
    p_notes: data.notes,
    p_amount: data.amount,
    p_charges: data.charges
  });

  if (error) {
    fail(error);
  }
}

/** Estorna um pagamento de fatura (a saída da conta/caixa é desfeita). */
export async function reverseCardPayment(settlementId: string): Promise<void> {
  const { error } = await supabase.rpc("reverse_card_payment", { p_settlement_id: settlementId });

  if (error) {
    fail(error);
  }
}
