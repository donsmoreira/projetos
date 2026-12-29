import { useEffect, useMemo, useState } from "react";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import ReportButtons from "../../components/ReportButtons/ReportButtons";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany } from "../../hooks/useCompany";
import { listAccountsWithBalance } from "../../services/bankAccountsService";
import { listCashClosings } from "../../services/cashSessionService";
import { formatCurrency } from "../../utils/currency";
import type { ReportDocument } from "../../utils/printReport";
import { METHOD_LABELS, RECEIPT_LABELS, RECEIPT_METHODS, toCents } from "../../utils/salePayment";

import type { AccountWithBalance } from "../../types/bankAccount";
import type { SalePaymentMethod } from "../../types/cashSale";
import type { CashClosingRow } from "../../types/cashSession";

import "../CashBreaks/CashBreaks.css";

type Filters = { startDate: string; endDate: string; cashId: string };

const METHODS = Object.keys(METHOD_LABELS) as SalePaymentMethod[];

function toISODate(date: Date) {
  const offset = date.getTimezoneOffset() * 60000;
  return new Date(date.getTime() - offset).toISOString().split("T")[0];
}

function monthStart() {
  const today = new Date();
  return toISODate(new Date(today.getFullYear(), today.getMonth(), 1));
}

function formatDate(value: string) {
  return value.split("-").reverse().join("/");
}

function formatDay(value: string) {
  return new Date(value).toLocaleDateString("pt-BR");
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

/** Relatórios → Fechamento de caixa: quanto entrou em cada forma de pagamento, por fechamento. */
function CashClosings() {
  const company = useCompany().active?.company;

  const [startDate, setStartDate] = useState(monthStart);
  const [endDate, setEndDate] = useState(() => toISODate(new Date()));
  const [cashId, setCashId] = useState("");
  const [cashAccounts, setCashAccounts] = useState<AccountWithBalance[]>([]);
  // Guarda para quais filtros as linhas valem: a impressão nunca mistura período e valores
  const [result, setResult] = useState<{ filters: Filters; rows: CashClosingRow[] } | null>(null);
  const [errorMessage, setErrorMessage] = useState("");

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters = useAppliedFilters<Filters>({ startDate, endDate, cashId });
  const applied = searchFilters.applied;
  const invalidPeriod = !applied.startDate || !applied.endDate || applied.startDate > applied.endDate;

  useEffect(() => {
    let active = true;

    listAccountsWithBalance("caixa")
      .then(accounts => {
        if (active) {
          setCashAccounts(accounts.filter(account => account.cash_role === "operacao"));
        }
      })
      .catch(() => {
        // Sem a lista de caixas o filtro fica só com "Todos"
      });

    return () => {
      active = false;
    };
  }, []);

  useEffect(() => {
    let active = true;

    if (invalidPeriod) {
      return;
    }

    listCashClosings({
      startDate: applied.startDate,
      endDate: applied.endDate,
      cashAccountId: applied.cashId
    })
      .then(rows => {
        if (active) {
          setResult({ filters: applied, rows });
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
  }, [applied, invalidPeriod]);

  const rows = useMemo(
    () => (result?.filters === applied ? result.rows : null),
    [result, applied]
  );

  const totals = useMemo(() => {
    const sum = (pick: (row: CashClosingRow) => number) =>
      (rows ?? []).reduce((total, row) => total + toCents(pick(row)), 0) / 100;

    return {
      methods: METHODS.map(method => ({ method, value: sum(row => row.methods[method]) })),
      total: sum(row => row.total),
      receipts: RECEIPT_METHODS.map(method => ({ method, value: sum(row => row.receipts[method]) })),
      receiptsTotal: sum(row => row.receiptsTotal)
    };
  }, [rows]);

  function getReport(): ReportDocument | null {
    if (!company || !rows) {
      return null;
    }

    return {
      company,
      title: "Relatório de fechamento de caixa",
      filters: [
        ["Período", `${formatDate(applied.startDate)} a ${formatDate(applied.endDate)}`],
        ["Caixa", applied.cashId
          ? cashAccounts.find(account => account.id === applied.cashId)?.name ?? rows[0]?.cashName ?? ""
          : "Todos os caixas"]
      ],
      columns: [
        { label: "Data" },
        ...METHODS.map(method => ({ label: METHOD_LABELS[method], isNumber: true })),
        { label: "Total vendas", isNumber: true },
        ...RECEIPT_METHODS.map(method => ({ label: RECEIPT_LABELS[method], isNumber: true })),
        { label: "Total rec. crediário", isNumber: true }
      ],
      landscape: true,
      rows: rows.map(row => [
        [`${formatDay(row.closedAt)} ${formatTime(row.closedAt)}`, row.cashName],
        ...METHODS.map(method => formatCurrency(row.methods[method])),
        formatCurrency(row.total),
        ...RECEIPT_METHODS.map(method => formatCurrency(row.receipts[method])),
        formatCurrency(row.receiptsTotal)
      ]),
      footer: [
        "Total do período",
        ...totals.methods.map(item => formatCurrency(item.value)),
        formatCurrency(totals.total),
        ...totals.receipts.map(item => formatCurrency(item.value)),
        formatCurrency(totals.receiptsTotal)
      ]
    };
  }

  return (
    <div className="breaks-page">
      <section className="breaks-header">
        <div>
          <h2>Fechamento de caixa</h2>
          <p>Vendas e recebimentos de crediário de cada fechamento, por forma. Cancelados, estornados e caixas ainda abertos não entram.</p>
        </div>

        <ReportButtons getReport={getReport} disabled={!company || !rows?.length || Boolean(errorMessage)} />
      </section>

      <form
        className="breaks-filters"
        onSubmit={event => {
          event.preventDefault();
          searchFilters.apply();
        }}
      >
        <label>
          De
          <input type="date" value={startDate} onChange={event => setStartDate(event.target.value)} required />
        </label>

        <label>
          Até
          <input type="date" value={endDate} onChange={event => setEndDate(event.target.value)} required />
        </label>

        <label>
          Caixa
          <select value={cashId} onChange={event => setCashId(event.target.value)}>
            <option value="">Todos os caixas</option>
            {cashAccounts.map(account => (
              <option key={account.id} value={account.id}>{account.name}</option>
            ))}
          </select>
        </label>

        <FilterSearchButton pending={searchFilters.pending} />
      </form>

      {invalidPeriod ? (
        <div className="breaks-state breaks-state-error">A data inicial não pode ser maior que a final.</div>
      ) : errorMessage ? (
        <div className="breaks-state breaks-state-error">{errorMessage}</div>
      ) : !rows ? (
        <div className="breaks-state">Carregando...</div>
      ) : rows.length === 0 ? (
        <div className="breaks-state">Nenhum caixa foi fechado neste período.</div>
      ) : (
        <div className="breaks-table-wrapper">
          <table className="breaks-table breaks-table-wide">
            <thead>
              <tr>
                <th rowSpan={2}>Data</th>
                <th colSpan={METHODS.length + 1} className="breaks-group">Vendas</th>
                <th colSpan={RECEIPT_METHODS.length + 1} className="breaks-group">Recebimento de crediário</th>
              </tr>
              <tr>
                {METHODS.map((method, index) => (
                  <th key={method} className={`is-number${index === 0 ? " breaks-group" : ""}`}>{METHOD_LABELS[method]}</th>
                ))}
                <th className="is-number">Total</th>
                {RECEIPT_METHODS.map((method, index) => (
                  <th key={method} className={`is-number${index === 0 ? " breaks-group" : ""}`}>{METHOD_LABELS[method]}</th>
                ))}
                <th className="is-number">Total</th>
              </tr>
            </thead>

            <tbody>
              {rows.map(row => (
                <tr key={row.sessionId}>
                  <td>
                    {formatDay(row.closedAt)}
                    <small>{formatTime(row.closedAt)} · {row.cashName}</small>
                  </td>
                  {METHODS.map(method => (
                    <td key={method} className="is-number">{formatCurrency(row.methods[method])}</td>
                  ))}
                  <td className="is-number"><strong>{formatCurrency(row.total)}</strong></td>
                  {RECEIPT_METHODS.map(method => (
                    <td key={method} className="is-number">{formatCurrency(row.receipts[method])}</td>
                  ))}
                  <td className="is-number"><strong>{formatCurrency(row.receiptsTotal)}</strong></td>
                </tr>
              ))}
            </tbody>

            <tfoot>
              <tr>
                <td>Total do período</td>
                {totals.methods.map(item => (
                  <td key={item.method} className="is-number">{formatCurrency(item.value)}</td>
                ))}
                <td className="is-number">{formatCurrency(totals.total)}</td>
                {totals.receipts.map(item => (
                  <td key={item.method} className="is-number">{formatCurrency(item.value)}</td>
                ))}
                <td className="is-number">{formatCurrency(totals.receiptsTotal)}</td>
              </tr>
            </tfoot>
          </table>
        </div>
      )}
    </div>
  );
}

export default CashClosings;
