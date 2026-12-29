import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type { BankTransaction } from "../types/bankAccount";
import type { ReceiptMethod } from "../types/cashReceipt";
import type { SalePaymentMethod } from "../types/cashSale";
import type { CashBreak, CashClosingRow, CashSession } from "../types/cashSession";

const NUMBER_FIELDS = [
  "opening_expected",
  "opening_counted",
  "opening_difference",
  "closing_expected",
  "closing_counted",
  "closing_difference",
  "to_backoffice",
  "to_bank",
  "reserve"
] as const;

function normalizeSession(row: Record<string, unknown>): CashSession {
  const session = { ...row } as Record<string, unknown>;

  for (const field of NUMBER_FIELDS) {
    if (session[field] !== null && session[field] !== undefined) {
      session[field] = Number(session[field]);
    }
  }

  return session as unknown as CashSession;
}

function fail(error: { message: string }): never {
  throw new Error(translateCompanyError(error.message));
}

/** Turnos de um caixa, do mais recente para o mais antigo. */
export async function listCashSessions(
  cashAccountId: string,
  limit = 30
): Promise<CashSession[]> {
  const { data, error } = await supabase
    .from("cash_sessions")
    .select("*")
    .eq("cash_account_id", cashAccountId)
    .order("opened_at", { ascending: false })
    .limit(limit);

  if (error) {
    fail(error);
  }

  return (data ?? []).map(normalizeSession);
}

export async function getCashSession(sessionId: string): Promise<CashSession> {
  const { data, error } = await supabase
    .from("cash_sessions")
    .select("*")
    .eq("id", sessionId)
    .single();

  if (error) {
    fail(error);
  }

  return normalizeSession(data);
}

/** Movimentações de dinheiro do caixa em um turno, na ordem em que foram lançadas. */
export async function listSessionTransactions(
  cashAccountId: string,
  sessionId: string
): Promise<BankTransaction[]> {
  const { data, error } = await supabase
    .from("bank_transactions")
    .select("*")
    .eq("bank_account_id", cashAccountId)
    .eq("cash_session_id", sessionId)
    .order("created_at", { ascending: true });

  if (error) {
    fail(error);
  }

  return (data ?? []).map(row => ({ ...row, value: Number(row.value || 0) })) as BankTransaction[];
}

/** Turnos abertos agora (um por caixa), por id do caixa. */
export async function listOpenSessions(): Promise<Map<string, CashSession>> {
  const { data, error } = await supabase
    .from("cash_sessions")
    .select("*")
    .eq("status", "aberto");

  if (error) {
    fail(error);
  }

  return new Map(
    (data ?? []).map(row => {
      const session = normalizeSession(row);
      return [session.cash_account_id, session];
    })
  );
}

/**
 * Abre o caixa conferindo o troco.
 * expected = valor que a pessoa viu na tela (o banco confere se não mudou).
 */
export async function openCashSession(data: {
  cashAccountId: string;
  counted: number;
  expected: number;
  acceptDifference: boolean;
  notes: string;
}): Promise<void> {
  const { error } = await supabase.rpc("open_cash_session", {
    p_account_id: data.cashAccountId,
    p_counted: data.counted,
    p_expected: data.expected,
    p_accept_difference: data.acceptDifference,
    p_notes: data.notes
  });

  if (error) {
    fail(error);
  }
}

/** Fecha o caixa (tudo numa operação só no banco: quebra, retaguarda, depósito e trava). */
export async function closeCashSession(data: {
  sessionId: string;
  counted: number;
  expected: number;
  acceptDifference: boolean;
  toBackoffice: number;
  backofficeAccountId: string | null;
  toBank: number;
  bankAccountId: string | null;
  notes: string;
}): Promise<void> {
  const { error } = await supabase.rpc("close_cash_session", {
    p_session_id: data.sessionId,
    p_counted: data.counted,
    p_expected: data.expected,
    p_accept_difference: data.acceptDifference,
    p_to_backoffice: data.toBackoffice,
    p_backoffice_account_id: data.backofficeAccountId,
    p_to_bank: data.toBank,
    p_bank_account_id: data.bankAccountId,
    p_notes: data.notes
  });

  if (error) {
    fail(error);
  }
}

/** Reabre o último fechamento (só administrador). */
export async function reopenCashSession(sessionId: string): Promise<void> {
  const { error } = await supabase.rpc("reopen_cash_session", {
    p_session_id: sessionId
  });

  if (error) {
    fail(error);
  }
}

const PAGE_SIZE = 1000;

/** O banco devolve no máximo 1000 linhas por vez: busca página por página até o fim. */
async function fetchAll<T>(
  getPage: (from: number, to: number) => PromiseLike<{ data: unknown; error: { message: string } | null }>
): Promise<T[]> {
  const rows: T[] = [];

  for (;;) {
    const { data, error } = await getPage(rows.length, rows.length + PAGE_SIZE - 1);

    if (error) {
      fail(error);
    }

    const page = (data ?? []) as T[];
    rows.push(...page);

    if (page.length < PAGE_SIZE) {
      return rows;
    }
  }
}

/** Fechamentos do período (pela data em que o caixa foi fechado), com as vendas e os recebimentos de crediário por forma. */
export async function listCashClosings(filters: {
  startDate: string;
  endDate: string;
  cashAccountId: string;
}): Promise<CashClosingRow[]> {
  // Dia no horário de Brasília
  const start = `${filters.startDate}T00:00:00-03:00`;
  const end = `${filters.endDate}T23:59:59.999-03:00`;

  const [sessions, payments, receipts] = await Promise.all([
    fetchAll<{ id: string; closed_at: string; cash: { name: string } | null }>((from, to) => {
      let query = supabase
        .from("cash_sessions")
        .select("id, closed_at, cash:bank_accounts!cash_account_id (name)")
        .eq("status", "fechado")
        .gte("closed_at", start)
        .lte("closed_at", end);

      if (filters.cashAccountId) {
        query = query.eq("cash_account_id", filters.cashAccountId);
      }

      return query.order("closed_at").order("id").range(from, to);
    }),
    fetchAll<{ method: SalePaymentMethod; amount: number | string; sale: { cash_session_id: string } }>((from, to) => {
      let query = supabase
        .from("cash_sale_payments")
        .select("method, amount, sale:cash_sales!inner (cash_session_id, session:cash_sessions!inner (id))")
        .eq("sale.status", "finalizada")
        .eq("sale.session.status", "fechado")
        .gte("sale.session.closed_at", start)
        .lte("sale.session.closed_at", end);

      if (filters.cashAccountId) {
        query = query.eq("sale.cash_account_id", filters.cashAccountId);
      }

      return query.order("id").range(from, to);
    }),
    fetchAll<{ method: ReceiptMethod; amount: number | string; cash_session_id: string }>((from, to) => {
      let query = supabase
        .from("cash_receipts")
        .select("method, amount, cash_session_id, session:cash_sessions!inner (id)")
        .eq("status", "ativo")
        .eq("session.status", "fechado")
        .gte("session.closed_at", start)
        .lte("session.closed_at", end);

      if (filters.cashAccountId) {
        query = query.eq("cash_account_id", filters.cashAccountId);
      }

      return query.order("id").range(from, to);
    })
  ]);

  // Soma em centavos, para não sobrar fração
  const cents = new Map(sessions.map(session => [
    session.id,
    { dinheiro: 0, pix: 0, debito: 0, credito: 0, crediario: 0 } satisfies Record<SalePaymentMethod, number>
  ]));

  for (const payment of payments) {
    const session = cents.get(payment.sale.cash_session_id);

    if (session) {
      session[payment.method] += Math.round(Number(payment.amount) * 100);
    }
  }

  const receiptCents = new Map(sessions.map(session => [
    session.id,
    { dinheiro: 0, pix: 0, debito: 0, credito: 0 } satisfies Record<ReceiptMethod, number>
  ]));

  for (const receipt of receipts) {
    const session = receiptCents.get(receipt.cash_session_id);

    if (session) {
      session[receipt.method] += Math.round(Number(receipt.amount) * 100);
    }
  }

  return sessions.map(session => {
    const methods = { ...cents.get(session.id)! };
    const total = Object.values(methods).reduce((sum, value) => sum + value, 0);
    const received = { ...receiptCents.get(session.id)! };
    const receiptsTotal = Object.values(received).reduce((sum, value) => sum + value, 0);

    for (const method of Object.keys(received) as ReceiptMethod[]) {
      received[method] /= 100;
    }

    for (const method of Object.keys(methods) as SalePaymentMethod[]) {
      methods[method] /= 100;
    }

    return {
      sessionId: session.id,
      closedAt: session.closed_at,
      cashName: session.cash?.name ?? "Caixa",
      methods,
      total: total / 100,
      receipts: received,
      receiptsTotal: receiptsTotal / 100
    };
  });
}

type BreakRow = {
  id: string;
  transaction_date: string;
  created_at: string;
  bank_account_id: string;
  value: number | string;
  reference_type: string | null;
  reference_id: string | null;
  user_id: string | null;
  bank_accounts: { name: string } | { name: string }[] | null;
};

/** Lançamentos de quebra de caixa no período (com o turno de cada um). */
export async function listCashBreaks(filters: {
  startDate: string;
  endDate: string;
  cashAccountId: string;
}): Promise<CashBreak[]> {
  let query = supabase
    .from("bank_transactions")
    .select("id, transaction_date, created_at, bank_account_id, value, reference_type, reference_id, user_id, bank_accounts (name)")
    .eq("transaction_type", "cash_adjustment")
    .gte("transaction_date", filters.startDate)
    .lte("transaction_date", filters.endDate)
    .order("transaction_date", { ascending: false })
    .order("created_at", { ascending: false });

  if (filters.cashAccountId) {
    query = query.eq("bank_account_id", filters.cashAccountId);
  }

  const { data, error } = await query;

  if (error) {
    fail(error);
  }

  const rows = (data ?? []) as unknown as BreakRow[];
  const sessionIds = [...new Set(rows.map(row => row.reference_id).filter(Boolean))] as string[];

  const sessions = new Map<string, CashSession>();

  if (sessionIds.length > 0) {
    const { data: sessionRows, error: sessionError } = await supabase
      .from("cash_sessions")
      .select("*")
      .in("id", sessionIds);

    if (sessionError) {
      fail(sessionError);
    }

    for (const row of sessionRows ?? []) {
      const session = normalizeSession(row);
      sessions.set(session.id, session);
    }
  }

  return rows.map(row => {
    const account = Array.isArray(row.bank_accounts) ? row.bank_accounts[0] : row.bank_accounts;
    const session = row.reference_id ? sessions.get(row.reference_id) : undefined;
    const atOpening = row.reference_type === "cash_opening";

    return {
      id: row.id,
      date: row.transaction_date,
      createdAt: row.created_at,
      cashAccountId: row.bank_account_id,
      cashName: account?.name ?? "Caixa",
      moment: atOpening ? "abertura" : "fechamento",
      sessionId: row.reference_id,
      expected: session ? (atOpening ? session.opening_expected : session.closing_expected) : null,
      counted: session ? (atOpening ? session.opening_counted : session.closing_counted) : null,
      difference: Number(row.value || 0),
      userId: row.user_id
    };
  });
}
