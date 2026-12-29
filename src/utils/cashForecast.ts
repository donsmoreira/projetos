/** Fluxo de caixa projetado: saldo de hoje + o que vai receber − o que vai pagar, dia a dia. */

export interface ForecastEntry {
  id: string;
  kind: "receber" | "pagar";
  /** Cliente ou fornecedor */
  party: string;
  description: string;
  dueDate: string;
  value: number;
}

export interface ForecastDay {
  /** "" = as vencidas, contadas antes de hoje */
  date: string;
  entries: ForecastEntry[];
  income: number;
  expense: number;
  balance: number;
}

export interface Forecast {
  days: ForecastDay[];
  income: number;
  expense: number;
  finalBalance: number;
  /** Primeira linha em que o saldo previsto fica negativo */
  firstNegative: ForecastDay | null;
}

const toCents = (value: number) => Math.round(value * 100);

export function buildForecast(
  balance: number,
  entries: ForecastEntry[],
  today: string,
  endDate: string,
  includeOverdue: boolean
): Forecast {
  const byDate = new Map<string, ForecastEntry[]>();

  for (const entry of entries) {
    if (entry.dueDate > endDate || (entry.dueDate < today && !includeOverdue)) {
      continue;
    }

    const key = entry.dueDate < today ? "" : entry.dueDate;
    byDate.set(key, [...(byDate.get(key) ?? []), entry]);
  }

  let running = toCents(balance);
  let income = 0;
  let expense = 0;

  const sum = (list: ForecastEntry[], kind: ForecastEntry["kind"]) =>
    list.reduce((total, entry) => entry.kind === kind ? total + toCents(entry.value) : total, 0);

  // "" vem antes de qualquer data
  const days = [...byDate.entries()]
    .sort(([a], [b]) => a.localeCompare(b))
    .map(([date, list]) => {
      const dayIncome = sum(list, "receber");
      const dayExpense = sum(list, "pagar");

      income += dayIncome;
      expense += dayExpense;
      running += dayIncome - dayExpense;

      return { date, entries: list, income: dayIncome / 100, expense: dayExpense / 100, balance: running / 100 };
    });

  return {
    days,
    income: income / 100,
    expense: expense / 100,
    finalBalance: running / 100,
    firstNegative: days.find(day => day.balance < 0) ?? null
  };
}
