import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";
import { fetchAll } from "./fetchAll";

import type {
  CashSale,
  CashSaleData,
  CashSaleItem,
  CashSalePayment,
  OpenConsultation
} from "../types/cashSale";

const SALE_NUMBERS = ["subtotal", "discount", "total", "change_amount"] as const;

const SALE_COLUMNS = `
  *,
  cash_sale_items (id, position, service_id, product_id, description, quantity, unit_price, total),
  cash_sale_payments (
    id, position, method, amount, received_amount, change_amount, card_brand, card_machine_name,
    installments, fee_amount, net_amount, parcels
  )
`;

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

function normalizeSale(row: Record<string, unknown>): CashSale {
  const { cash_sale_items: items, cash_sale_payments: payments, ...sale } = row;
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

  result.payments = ((payments ?? []) as CashSalePayment[])
    .map(payment => ({
      ...payment,
      amount: Number(payment.amount),
      received_amount: payment.received_amount === null ? null : Number(payment.received_amount),
      change_amount: Number(payment.change_amount),
      installments: Number(payment.installments),
      fee_amount: Number(payment.fee_amount),
      net_amount: Number(payment.net_amount),
      parcels: payment.parcels?.map(parcel => ({ ...parcel, amount: Number(parcel.amount) })) ?? null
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
  const rows = await fetchAll<Record<string, unknown>>((from, to) => {
    let query = supabase
      .from("cash_sales")
      .select(SALE_COLUMNS)
      .eq("cash_account_id", filters.cashAccountId);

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

    return query
      .order("number", { ascending: false })
      .order("id")
      .range(from, to);
  });

  return rows.map(normalizeSale);
}

/**
 * Finaliza a venda numa operação só no banco (função finish_cash_sale_with_document):
 * grava a venda, os itens e o financeiro juntos, ou nada muda.
 * Repetir com o mesmo requestId devolve a mesma venda, sem duplicar.
 */
export async function createCashSale(requestId: string, sale: CashSaleData): Promise<CashSale> {
  const { data: saleId, error } = await supabase.rpc("finish_cash_sale_with_document", {
    p_request_id: requestId,
    p_cash_account_id: sale.cashAccountId,
    p_items: [
      ...sale.consultationIds.map(id => ({ charge_id: id })),
      ...sale.items.map(item => ({
        [item.kind === "produto" ? "product_id" : "service_id"]: item.id,
        quantity: item.quantity,
        unit_price: item.unitPrice
      }))
    ],
    p_expected_total: sale.expectedTotal,
    p_discount: sale.discount,
    p_client_id: sale.clientId,
    p_client_document: sale.clientDocument || null,
    p_payments: sale.payments.map(payment => ({
      method: payment.method,
      amount: payment.amount,
      received: payment.received,
      bank_account_id: payment.bankAccountId,
      card_brand: payment.cardBrand,
      card_machine_id: payment.cardMachineId,
      installments: payment.installments,
      parcels: payment.parcels
    }))
  });

  if (error) {
    fail(error);
  }

  const { data, error: readError } = await supabase
    .from("cash_sales")
    .select(SALE_COLUMNS)
    .eq("id", saleId)
    .single();

  if (readError) {
    fail(readError);
  }

  return normalizeSale(data);
}

/** Consultas da Psicologia finalizadas e ainda não recebidas, da mais antiga para a mais nova. */
export async function listOpenConsultations(): Promise<OpenConsultation[]> {
  const PAGE = 1000;
  const rows: OpenConsultation[] = [];

  for (;;) {
    const { data, error } = await supabase
      .rpc("cash_open_consultations")
      .order("charge_date")
      .order("client_name")
      .order("charge_id")
      .range(rows.length, rows.length + PAGE - 1);

    if (error) {
      fail(error);
    }

    const page = (data ?? []) as OpenConsultation[];
    rows.push(...page.map(row => ({ ...row, amount: Number(row.amount) })));

    if (page.length < PAGE) {
      return rows;
    }
  }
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
