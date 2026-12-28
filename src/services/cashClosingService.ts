import type { Company } from "../types/company";
import { printCashClosing } from "../utils/cashClosingReport";
import type { PrintFormat } from "../utils/printPage";

import { listCashSales } from "./cashSalesService";
import { getCashSession, listSessionTransactions } from "./cashSessionService";
import { listCompanyMembers } from "./companyService";

/** Busca tudo do turno fechado e abre a impressão do fechamento. */
export async function printSessionClosing(
  company: Company,
  cash: { id: string; name: string },
  sessionId: string,
  format: PrintFormat
): Promise<void> {
  const [session, sales, transactions, members] = await Promise.all([
    getCashSession(sessionId),
    listCashSales({ cashAccountId: cash.id, sessionId }),
    listSessionTransactions(cash.id, sessionId),
    // Sem os nomes de quem abriu e fechou, o fechamento sai do mesmo jeito
    listCompanyMembers(company.id).catch(() => [])
  ]);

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
    transactions
  }, format);
}
