import { useEffect, useMemo, useState } from "react";

import { AlertTriangle, CircleCheck } from "lucide-react";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import ReportButtons from "../../components/ReportButtons/ReportButtons";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany } from "../../hooks/useCompany";
import { getForecastData } from "../../services/dashboardService";
import { buildForecast } from "../../utils/cashForecast";
import type { ForecastDay, ForecastEntry } from "../../utils/cashForecast";
import { formatCurrency } from "../../utils/currency";
import { formatDateBR } from "../../utils/entryBatch";
import { todayISO } from "../../utils/entryFilters";
import type { ReportDocument } from "../../utils/printReport";

import "../CashBreaks/CashBreaks.css";
import "./CashForecast.css";

type ForecastData = { balance: number; entries: ForecastEntry[] };

function inDays(count: number) {
  const date = new Date(`${todayISO()}T12:00:00Z`);
  date.setUTCDate(date.getUTCDate() + count);
  return date.toISOString().slice(0, 10);
}

const dayLabel = (day: ForecastDay) => day.date ? formatDateBR(day.date) : "Vencidas";

const entryLabel = (entry: ForecastEntry) =>
  `${entry.kind === "receber" ? "Receber" : "Pagar"}: ${entry.party} · ${entry.description} (${formatCurrency(entry.value)})`;

/** Relatórios → Fluxo projetado: quanto vai ter em caixa e bancos nos próximos dias. Cartões não entram. */
function CashForecast() {
  const company = useCompany().active?.company;

  const [endDate, setEndDate] = useState(() => inDays(30));
  const [overdue, setOverdue] = useState<"sim" | "nao">("sim");
  // A cada Buscar os dados são lidos de novo; guarda para qual busca eles valem
  const [search, setSearch] = useState(0);
  const [result, setResult] = useState<{ search: number; data: ForecastData } | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  const filters = useAppliedFilters({ endDate, overdue });
  const today = todayISO();
  const invalidDate = !filters.applied.endDate || filters.applied.endDate < today;

  useEffect(() => {
    let active = true;

    getForecastData()
      .then(data => {
        if (active) {
          setResult({ search, data });
          setErrorMessage("");
        }
      })
      .catch(error => {
        if (active) {
          setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar o relatório.");
        }
      });

    return () => {
      active = false;
    };
  }, [search]);

  const data = result?.search === search ? result.data : null;

  const forecast = useMemo(
    () => data && !invalidDate
      ? buildForecast(data.balance, data.entries, today, filters.applied.endDate, filters.applied.overdue === "sim")
      : null,
    [data, invalidDate, today, filters.applied]
  );

  const alert = !data || !forecast
    ? null
    : forecast.firstNegative
      ? {
        danger: true,
        text: forecast.firstNegative.date
          ? `Pode faltar dinheiro em ${formatDateBR(forecast.firstNegative.date)}: o saldo previsto fica em ${formatCurrency(forecast.firstNegative.balance)}.`
          : `Pagando hoje o que já venceu, o saldo fica em ${formatCurrency(forecast.firstNegative.balance)}.`
      }
      : data.balance < 0
        ? { danger: true, text: `O saldo de hoje já está negativo: ${formatCurrency(data.balance)}.` }
        : { danger: false, text: "Pelo que está lançado, não falta dinheiro neste período." };

  function getReport(): ReportDocument | null {
    if (!company || !data || !forecast) {
      return null;
    }

    return {
      company,
      title: "Fluxo de caixa projetado",
      filters: [
        ["Período", `${formatDateBR(today)} a ${formatDateBR(filters.applied.endDate)}`],
        ["Contas vencidas", filters.applied.overdue === "sim" ? "Contadas como de hoje" : "Não contadas"],
        ["Observação", "Cartões de crédito não entram"]
      ],
      summary: [
        ["Saldo de hoje", formatCurrency(data.balance)],
        ["A receber", formatCurrency(forecast.income)],
        ["A pagar", formatCurrency(forecast.expense)],
        ["Saldo previsto no fim", formatCurrency(forecast.finalBalance)]
      ],
      columns: [
        { label: "Dia" },
        { label: "Contas", isLong: true },
        { label: "A receber", isNumber: true },
        { label: "A pagar", isNumber: true },
        { label: "Saldo previsto", isNumber: true }
      ],
      rows: forecast.days.map(day => [
        dayLabel(day),
        day.entries.map(entryLabel),
        formatCurrency(day.income),
        formatCurrency(day.expense),
        formatCurrency(day.balance)
      ]),
      footer: ["Total", "", formatCurrency(forecast.income), formatCurrency(forecast.expense), formatCurrency(forecast.finalBalance)]
    };
  }

  return (
    <div className="breaks-page">
      <section className="breaks-header">
        <div>
          <h2>Fluxo de caixa projetado</h2>
          <p>Saldo de hoje, mais o que você vai receber, menos o que vai pagar. Cartões de crédito não entram.</p>
        </div>

        <ReportButtons getReport={getReport} disabled={!company || !forecast?.days.length || Boolean(errorMessage)} />
      </section>

      <form
        className="breaks-filters"
        onSubmit={event => {
          event.preventDefault();
          filters.apply();
          setSearch(current => current + 1);
        }}
      >
        <label>
          Até
          <input type="date" value={endDate} min={today} onChange={event => setEndDate(event.target.value)} required />
        </label>

        <label>
          Contas vencidas
          <select value={overdue} onChange={event => setOverdue(event.target.value as "sim" | "nao")}>
            <option value="sim">Contar como de hoje</option>
            <option value="nao">Não contar</option>
          </select>
        </label>

        <FilterSearchButton pending={filters.pending} />
      </form>

      {invalidDate ? (
        <div className="breaks-state breaks-state-error">Escolha uma data de hoje em diante.</div>
      ) : errorMessage ? (
        <div className="breaks-state breaks-state-error">{errorMessage}</div>
      ) : !data || !forecast ? (
        <div className="breaks-state">Carregando...</div>
      ) : (
        <>
          <section className="breaks-summary">
            <div>
              <span>Saldo de hoje</span>
              <strong className={data.balance < 0 ? "is-expense" : ""}>{formatCurrency(data.balance)}</strong>
            </div>
            <div>
              <span>A receber</span>
              <strong className="is-income">{formatCurrency(forecast.income)}</strong>
            </div>
            <div>
              <span>A pagar</span>
              <strong className="is-expense">{formatCurrency(forecast.expense)}</strong>
            </div>
            <div>
              <span>Saldo em {formatDateBR(filters.applied.endDate)}</span>
              <strong className={forecast.finalBalance < 0 ? "is-expense" : ""}>{formatCurrency(forecast.finalBalance)}</strong>
            </div>
          </section>

          {alert && (
            <div className={`forecast-alert${alert.danger ? " is-danger" : ""}`} role="status">
              {alert.danger ? <AlertTriangle size={18} /> : <CircleCheck size={18} />}
              {alert.text}
            </div>
          )}

          {forecast.days.length === 0 ? (
            <div className="breaks-state">Nenhuma conta em aberto para este período.</div>
          ) : (
            <div className="breaks-table-wrapper">
              <table className="breaks-table forecast-table">
                <thead>
                  <tr>
                    <th>Dia</th>
                    <th>Contas</th>
                    <th className="is-number">A receber</th>
                    <th className="is-number">A pagar</th>
                    <th className="is-number">Saldo previsto</th>
                  </tr>
                </thead>
                <tbody>
                  {forecast.days.map(day => (
                    <tr key={day.date || "vencidas"}>
                      <td><strong>{dayLabel(day)}</strong></td>
                      <td className="forecast-entries">
                        {day.entries.map(entry => (
                          <span key={`${entry.kind}-${entry.id}`}>
                            <b className={entry.kind === "receber" ? "is-income" : "is-expense"}>
                              {entry.kind === "receber" ? "+" : "−"} {formatCurrency(entry.value)}
                            </b>{" "}
                            {entry.party} · {entry.description}
                            {!day.date && ` (venceu em ${formatDateBR(entry.dueDate)})`}
                          </span>
                        ))}
                      </td>
                      <td className="is-number">{day.income ? formatCurrency(day.income) : "—"}</td>
                      <td className="is-number">{day.expense ? formatCurrency(day.expense) : "—"}</td>
                      <td className={`is-number ${day.balance < 0 ? "is-expense" : ""}`}>
                        <strong>{formatCurrency(day.balance)}</strong>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>
          )}
        </>
      )}
    </div>
  );
}

export default CashForecast;
