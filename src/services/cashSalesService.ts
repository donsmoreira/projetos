import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type {
  CardMachineSettings,
  CashSale,
  CashSaleData,
  CashSaleItem
} from "../types/cashSale";

const SALE_NUMBERS = [
  "installments",
  "subtotal",
  "discount",
  "total",
  "change_amount",
  "fee_amount",
  "net_amount"
] as const;

export const DEFAULT_MACHINE_SETTINGS: CardMachineSettings = {
  debitRate: 0,
  debitDays: 1,
  creditRate: 0,
  creditInstallmentRate: 0,
  creditDays: 30
};

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

function normalizeSale(row: Record<string, unknown>): CashSale {
  const { cash_sale_items: items, ...sale } = row;
  const result: Record<string, unknown> = { ...sale };

  for (const field of SALE_NUMBERS) {
    result[field] = Number(sale[field] ?? 0);
  }

  result.items = ((items ?? []) as CashSaleItem[])
    .map(item => ({
      ...item,
      quantity: Number(item.quantity),
      unit_price: Number(item.unit_price),
      total: Number(item.total)
    }))
    .sort((a, b) => a.position - b.position);

  return result as unknown as CashSale;
}

/** Vendas de um caixa, da mais nova para a mais antiga: de um turno ou de um período. */
export async function listCashSales(filters: {
  cashAccountId: string;
  sessionId?: string;
  startDate?: string;
  endDate?: string;
}): Promise<CashSale[]> {
  let query = supabase
    .from("cash_sales")
    .select("*, cash_sale_items (id, position, description, quantity, unit_price, total)")
    .eq("cash_account_id", filters.cashAccountId)
    .order("number", { ascending: false });

  if (filters.sessionId) {
    query = query.eq("cash_session_id", filters.sessionId);
  }

  // Dia no horário de Brasília
  if (filters.startDate) {
    query = query.gte("created_at", `${filters.startDate}T00:00:00-03:00`);
  }

  if (filters.endDate) {
    query = query.lte("created_at", `${filters.endDate}T23:59:59.999-03:00`);
  }

  const { data, error } = await query;

  if (error) {
    fail(error);
  }

  return (data ?? []).map(normalizeSale);
}

/**
 * Finaliza a venda numa operação só no banco (função create_cash_sale):
 * grava a venda, os itens e o financeiro juntos, ou nada muda.
 * Repetir com o mesmo requestId devolve a mesma venda, sem duplicar.
 */
export async function createCashSale(requestId: string, sale: CashSaleData): Promise<CashSale> {
  const { data: saleId, error } = await supabase.rpc("create_cash_sale", {
    p_request_id: requestId,
    p_cash_account_id: sale.cashAccountId,
    p_items: sale.items.map(item => ({ service_id: item.serviceId, quantity: item.quantity })),
    p_expected_total: sale.expectedTotal,
    p_payment_method: sale.paymentMethod,
    p_discount: sale.discount,
    p_client_id: sale.clientId,
    p_received: sale.received,
    p_bank_account_id: sale.bankAccountId,
    p_card_brand: sale.cardBrand,
    p_installments: sale.installments,
    p_first_due: sale.firstDueDate
  });

  if (error) {
    fail(error);
  }

  const { data, error: readError } = await supabase
    .from("cash_sales")
    .select("*, cash_sale_items (id, position, description, quantity, unit_price, total)")
    .eq("id", saleId)
    .single();

  if (readError) {
    fail(readError);
  }

  return normalizeSale(data);
}

/** Cancela a venda e desfaz o financeiro dela. */
export async function cancelCashSale(saleId: string, reason: string): Promise<void> {
  const { error } = await supabase.rpc("cancel_cash_sale", {
    p_sale_id: saleId,
    p_reason: reason
  });

  if (error) {
    fail(error);
  }
}

export async function getMachineSettings(): Promise<CardMachineSettings> {
  const { data, error } = await supabase
    .from("card_machine_settings")
    .select("*")
    .maybeSingle();

  if (error) {
    fail(error);
  }

  if (!data) {
    return DEFAULT_MACHINE_SETTINGS;
  }

  return {
    debitRate: Number(data.debit_rate),
    debitDays: Number(data.debit_days),
    creditRate: Number(data.credit_rate),
    creditInstallmentRate: Number(data.credit_installment_rate),
    creditDays: Number(data.credit_days)
  };
}

export async function saveMachineSettings(companyId: string, settings: CardMachineSettings): Promise<void> {
  const { error } = await supabase
    .from("card_machine_settings")
    .upsert({
      company_id: companyId,
      debit_rate: settings.debitRate,
      debit_days: settings.debitDays,
      credit_rate: settings.creditRate,
      credit_installment_rate: settings.creditInstallmentRate,
      credit_days: settings.creditDays,
      updated_at: new Date().toISOString()
    });

  if (error) {
    fail(error);
  }
}
