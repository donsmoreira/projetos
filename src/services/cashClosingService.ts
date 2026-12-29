import type { Company } from "../types/company";
import { printCashClosing } from "../utils/cashClosingReport";
import type { PrintFormat } from "../utils/printPage";

import { listAccountsWithBalance } from "./bankAccountsService";
import { listCashReceipts } from "./cashReceiptsService";
import { listCashSales } from "./cashSalesService";
import { getCashSession, listSessionTransactions } from "./cashSessionService";
import { listCompanyMembers } from "./companyService";

/** O que está preenchido na tela Fechar caixa, com o turno ainda aberto */
export type ClosingDraft = {
  /** null = ainda não contou */
  counted: number | null;
  toBackoffice: number;
  toBank: number;
  notes: string;
};

const round = (value: number) => Math.round(value * 100) / 100;

/**
 * Busca tudo do turno e abre a impressão do fechamento, sem mudar nada no caixa.
 * Com o turno aberto, usa o saldo de agora e o que está preenchido na tela (draft).
 */
export async function printSessionClosing(
  company: Company,
  cash: { id: string; name: string },
  sessionId: string,
  format: PrintFormat,
  draft?: ClosingDraft
): Promise<void> {
  const [saved, sales, receipts, transactions, members, accounts] = await Promise.all([
    getCashSession(sessionId),
    listCashSales({ cashAccountId: cash.id, sessionId }),
    listCashReceipts({ cashAccountId: cash.id, sessionId }),
    listSessionTransactions(cash.id, sessionId),
    // Sem os nomes de quem abriu e fechou, o fechamento sai do mesmo jeito
    listCompanyMembers(company.id).catch(() => []),
    draft ? listAccountsWithBalance("caixa") : []
  ]);

  let session = saved;

  if (draft) {
    const account = accounts.find(item => item.id === cash.id);

    if (!account || saved.status !== "aberto") {
      throw new Error("Este caixa mudou enquanto a tela estava aberta. Atualize a página e tente de novo.");
    }

    const { counted, toBackoffice, toBank, notes } = draft;

    session = {
      ...saved,
      closing_expected: account.balance,
      closing_counted: counted,
      closing_difference: counted === null ? null : round(counted - account.balance),
      to_backoffice: toBackoffice,
      to_bank: toBank,
      reserve: counted === null ? null : round(counted - toBackoffice - toBank),
      closing_notes: notes.trim() || null
    };
  }

  const userName = (id: string | null) => {
    const member = members.find(item => item.userId === id);
    return member ? member.fullName || member.email : "";
  };

  printCashClosing({
    company,
    cashName: cash.name,
    session,
    openedBy: userName(session.opened_by),
    closedBy: userName(session.closed_by),
    sales,
    receipts,
    transactions
  }, format);
}
