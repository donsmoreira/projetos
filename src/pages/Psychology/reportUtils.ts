import type { FinancialRow, TherapySession } from "../../types/psychology";
import { todayISO } from "../../utils/entryBatch";
import { toISO } from "../Agenda/agendaUtils";

/** Primeiro e último dia do mês atual (AAAA-MM-DD) */
export function currentMonth() {
  const [year, month] = todayISO().split("-").map(Number);

  return { start: toISO(new Date(year, month - 1, 1)), end: toISO(new Date(year, month, 0)) };
}

/** Realizadas, faltas e a porcentagem de faltas */
export function attendanceSummary(sessions: TherapySession[]) {
  const missed = sessions.filter(item => item.attendance === "falta").length;

  return {
    done: sessions.length - missed,
    missed,
    missedRate: sessions.length ? `${Math.round((missed / sessions.length) * 100)}%` : "—"
  };
}

export type FinancialTotals = Omit<FinancialRow, "patient_id">;

/** Soma em centavos, para não sobrar diferença de arredondamento */
export function financialTotals(rows: FinancialRow[]): FinancialTotals {
  const sum = (pick: (row: FinancialRow) => number) =>
    rows.reduce((total, row) => total + Math.round(pick(row) * 100), 0) / 100;

  return {
    charged: sum(row => row.charged),
    paid: sum(row => row.paid),
    open_amount: sum(row => row.open_amount),
    overdue: sum(row => row.overdue),
    renegotiated: sum(row => row.renegotiated),
    to_charge: sum(row => row.to_charge)
  };
}
