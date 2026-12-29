import { useMemo, useState } from "react";

import { Link } from "react-router-dom";

import { Cell, Pie, PieChart, ResponsiveContainer, Tooltip } from "recharts";

import type { TooltipContentProps, TooltipValueType } from "recharts";

import FilterSearchButton from "../../../components/FilterSearchButton/FilterSearchButton";
import { CHART_COLORS, OTHERS_COLOR, SERIES_COLORS } from "../../../constants/chartPalette";
import { usePermissions } from "../../../hooks/useCompany";
import { useAppliedFilters } from "../../../hooks/useAppliedFilters";
import { todayISO } from "../../../utils/entryFilters";
import {
  buildHealthRows,
  filterHealthMovements,
  getHealthPeriod,
  sumHealth
} from "../../../utils/financialHealth";
import type {
  HealthMovement,
  HealthPeriod,
  HealthRow,
  HealthView
} from "../../../utils/financialHealth";

import type { BankAccountItem } from "../dashboardTypes";
import { formatCurrency, formatDate } from "../dashboardUtils";

const VIEWS: { value: HealthView; label: string; column: string }[] = [
  { value: "geral", label: "Geral", column: "Movimentação" },
  { value: "tipo", label: "Por tipo", column: "Tipo" },
  { value: "banco", label: "Por banco", column: "Banco / caixa" }
];

const PERIODS: { value: HealthPeriod; label: string }[] = [
  { value: "mes", label: "Este mês" },
  { value: "3meses", label: "Últimos 3 meses" },
  { value: "12meses", label: "Últimos 12 meses" }
];

function HealthTooltip({ active, payload }: TooltipContentProps<TooltipValueType, string | number>) {
  if (!active || !payload || payload.length === 0) {
    return null;
  }

  const row = payload[0].payload as HealthRow;

  return (
    <div className="health-tooltip">
      <strong>{row.name}</strong>
      <span>{formatCurrency(row.total)} · {row.percent.toLocaleString("pt-BR")}%</span>
    </div>
  );
}

type FinancialHealthProps = {
  movements: HealthMovement[];
  accounts: BankAccountItem[];
};

/** Apanhado geral de tudo que entrou e saiu, em pizza: geral, por tipo ou por banco. */
function FinancialHealth({ movements, accounts }: FinancialHealthProps) {
  const reports = usePermissions("relatorios");

  const [view, setView] = useState<HealthView>("geral");
  const [period, setPeriod] = useState<HealthPeriod>("12meses");

  // O período só vale depois de clicar em Buscar
  const search = useAppliedFilters(period);

  const today = todayISO();
  const { startDate, endDate } = getHealthPeriod(search.applied, today);

  const healthAccounts = useMemo(
    () => accounts.map(account => ({ id: account.id, name: account.bank, detail: account.account === "—" || account.account === "Dinheiro físico" ? "" : account.account })),
    [accounts]
  );

  const balances = useMemo(
    () => new Map(accounts.map(account => [account.id, account.balance])),
    [accounts]
  );

  const inPeriod = useMemo(
    () => filterHealthMovements(movements, startDate, endDate),
    [movements, startDate, endDate]
  );

  const rows = useMemo(
    () => buildHealthRows(inPeriod, view, healthAccounts),
    [inPeriod, view, healthAccounts]
  );

  // Cor presa a cada item: calculada sobre todas as movimentações, para não mudar com o período
  const colors = useMemo(() => {
    if (view === "geral") {
      return new Map<string, string>([
        ["entrada", CHART_COLORS.entradas],
        ["saida", CHART_COLORS.saidas]
      ]);
    }

    const all = buildHealthRows(filterHealthMovements(movements, "", "9999"), view, healthAccounts, 999);

    return new Map<string, string>(
      all.slice(0, SERIES_COLORS.length).map((row, index) => [row.key, SERIES_COLORS[index]])
    );
  }, [movements, view, healthAccounts]);

  const colorOf = (key: string) => colors.get(key) ?? OTHERS_COLOR;

  const totals = sumHealth(inPeriod);
  const slices = rows.filter(row => row.total > 0);
  const isBank = view === "banco";
  const bankTotal = accounts.reduce((sum, account) => sum + Math.round(account.balance * 100), 0) / 100;

  return (
    <section className="dashboard-section health">
      <header className="dashboard-section-title health-header">
        <div>
          <h3>Saúde financeira</h3>
          <p>
            Tudo que entrou e saiu de {formatDate(startDate)} a {formatDate(endDate)}.
            Transferências entre as suas contas não contam.
          </p>
        </div>

        {reports.canView && (
          <Link to="/relatorios" className="week-board-link">Ver relatório completo</Link>
        )}
      </header>

      <div className="health-controls">
        <div className="health-views" role="group" aria-label="O que a pizza mostra">
          {VIEWS.map(item => (
            <button
              key={item.value}
              type="button"
              className={view === item.value ? "is-active" : ""}
              aria-pressed={view === item.value}
              onClick={() => setView(item.value)}
            >
              {item.label}
            </button>
          ))}
        </div>

        <form
          className="health-period"
          onSubmit={event => {
            event.preventDefault();
            search.apply();
          }}
        >
          <select
            value={period}
            onChange={event => setPeriod(event.target.value as HealthPeriod)}
            aria-label="Período"
          >
            {PERIODS.map(item => (
              <option key={item.value} value={item.value}>{item.label}</option>
            ))}
          </select>
          <FilterSearchButton pending={search.pending} />
        </form>
      </div>

      <div className="health-body">
        <div className="health-chart">
          {slices.length === 0 ? (
            <p className="health-empty">Nenhuma entrada ou saída neste período.</p>
          ) : (
            <ResponsiveContainer width="100%" height={230}>
              <PieChart>
                <Tooltip content={HealthTooltip} />
                <Pie
                  data={slices}
                  dataKey="total"
                  nameKey="name"
                  outerRadius={102}
                  stroke={slices.length > 1 ? CHART_COLORS.surface : "none"}
                  strokeWidth={slices.length > 1 ? 2 : 0}
                  isAnimationActive={false}
                >
                  {slices.map(row => (
                    <Cell key={row.key} fill={colorOf(row.key)} />
                  ))}
                </Pie>
              </PieChart>
            </ResponsiveContainer>
          )}
        </div>

        <div className="dashboard-panel health-list">
          <div className="dashboard-table-wrapper">
            <table className="dashboard-table">
              <thead>
                <tr>
                  <th>{VIEWS.find(item => item.value === view)?.column}</th>
                  {isBank && <th className="table-value">Saldo atual</th>}
                  <th className="table-value">Parte</th>
                  <th className="table-value">Entrou</th>
                  <th className="table-value">Saiu</th>
                </tr>
              </thead>

              <tbody>
                {rows.length === 0 ? (
                  <tr>
                    <td colSpan={isBank ? 5 : 4} className="dashboard-table-message">
                      {isBank ? "Nenhuma conta bancária cadastrada." : "Nada para mostrar neste período."}
                    </td>
                  </tr>
                ) : (
                  rows.map(row => {
                    const balance = balances.get(row.key) ?? 0;

                    return (
                      <tr key={row.key}>
                        <td>
                          <span className="health-name">
                            <i style={{ background: colorOf(row.key) }} aria-hidden="true" />
                            <span>
                              {row.name}
                              {row.detail && <small>{row.detail}</small>}
                            </span>
                          </span>
                        </td>
                        {isBank && (
                          <td className={`table-value ${balance < 0 ? "payable-value" : "receivable-value"}`}>
                            {formatCurrency(balance)}
                          </td>
                        )}
                        <td className="table-value">{row.percent.toLocaleString("pt-BR")}%</td>
                        <td className="table-value">{row.income > 0 ? formatCurrency(row.income) : "—"}</td>
                        <td className="table-value">{row.expense > 0 ? formatCurrency(row.expense) : "—"}</td>
                      </tr>
                    );
                  })
                )}
              </tbody>

              <tfoot>
                <tr>
                  <td>Total</td>
                  {isBank && <td className="table-value">{formatCurrency(bankTotal)}</td>}
                  <td />
                  <td className="table-value">{formatCurrency(totals.income)}</td>
                  <td className="table-value">{formatCurrency(totals.expense)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          {slices.length > 0 && <p className={`health-result ${totals.balance < 0 ? "is-negative" : "is-positive"}`}>
            {totals.balance < 0 ? "Saiu mais do que entrou:" : "Sobrou no período:"}{" "}
            <strong>{formatCurrency(Math.abs(totals.balance))}</strong>
          </p>}
        </div>
      </div>
    </section>
  );
}

export default FinancialHealth;
