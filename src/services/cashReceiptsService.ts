import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type { CashReceipt, CashReceiptData } from "../types/cashReceipt";

const COLUMNS = `
  id, created_at, cash_session_id, cash_account_id, client_name, status, method, amount, change_amount,
  card_brand, card_machine_name, installments, fee_amount, net_amount, entries
`;

const PAGE_SIZE = 1000;

/** Recebimentos de crediário de um caixa, do mais novo para o mais antigo: de um turno ou de um período. */
export async function listCashReceipts(filters: {
  cashAccountId: string;
  sessionId?: string;
  startDate?: string;
  endDate?: string;
}): Promise<CashReceipt[]> {
  const rows: CashReceipt[] = [];

  for (;;) {
    let query = supabase
      .from("cash_receipts")
      .select(COLUMNS)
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

    const { data, error } = await query
      .order("created_at", { ascending: false })
      .order("id")
      .range(rows.length, rows.length + PAGE_SIZE - 1);

    if (error) {
      throw new Error(translateCompanyError(error.message));
    }

    const page = (data ?? []) as unknown as CashReceipt[];
    rows.push(...page.map(row => ({
      ...row,
      amount: Number(row.amount),
      change_amount: Number(row.change_amount),
      installments: Number(row.installments),
      fee_amount: Number(row.fee_amount),
      net_amount: Number(row.net_amount),
      entries: row.entries.map(entry => ({ ...entry, amount: Number(entry.amount) }))
    })));

    if (page.length < PAGE_SIZE) {
      return rows;
    }
  }
}

/**
 * Recebe contas de um cliente no caixa aberto, numa operação só no banco.
 * Repetir com o mesmo requestId não recebe duas vezes.
 */
export async function createCashReceipt(requestId: string, receipt: CashReceiptData): Promise<void> {
  const { error } = await supabase.rpc("cash_receive_receivables", {
    p_request_id: requestId,
    p_cash_account_id: receipt.cashAccountId,
    p_receivable_ids: receipt.receivableIds,
    p_expected_total: receipt.expectedTotal,
    p_value: receipt.value,
    p_method: receipt.method,
    p_keep_rest_open: receipt.keepRestOpen,
    p_received: receipt.received,
    p_bank_account_id: receipt.bankAccountId,
    p_card_machine_id: receipt.cardMachineId,
    p_card_brand: receipt.cardBrand,
    p_installments: receipt.installments
  });

  if (error) {
    throw new Error(translateCompanyError(error.message));
  }
}
