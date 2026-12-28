import { CHART_COLORS } from "../constants/chartPalette";
import { DIMENSION_LABELS } from "../types/businessDimension";
import type { BusinessDimension } from "../types/businessDimension";
import type { ReportDetailFilters, ReportFiltersData, ReportTransaction } from "../types/report";

import { NO_STATE, cityKey } from "./address";
import { getOriginLabel } from "./cashFlow";
import { formatCurrency } from "./currency";
import type { ReportDocument } from "./printReport";
import type { GroupedBar, PieSlice, TimeBucket } from "./reportCharts";

type ReportTable = Pick<ReportDocument, "columns" | "rows" | "rowColors" | "footer">;

const TYPE_LABELS: Record<string, string> = {
  payable_payment: "Pagamento de conta",
  receivable_receipt: "Recebimento de conta",
  manual: "Movimentação manual",
  transfer: "Transferência entre contas",
  card_settlement: "Pagamento de fatura",
  cash_adjustment: "Quebra de caixa"
};

export function formatTransactionType(value: string) {
  return TYPE_LABELS[value] || value;
}

export function formatReportDate(value: string) {
  return value.split("-").reverse().join("/");
}

/** Período e filtros que valem no relatório da tela, para o alto do papel. */
export function describeReportFilters(
  period: ReportFiltersData,
  filters: ReportDetailFilters,
  transactions: ReportTransaction[],
  groups: { id: string; name: string }[]
): [string, string][] {
  const groupName = (id: string) => groups.find(item => item.id === id)?.name ?? "";
  const kinds = { todos: "Todas", entrada: "Só entradas", saida: "Só saídas" };

  const details: [string, string][] = [
    ["Conta / caixa", filters.accountId
      && (transactions.find(item => item.accountId === filters.accountId)?.accountName ?? "")],
    ["Conta gerencial", groupName(filters.managementAccountId)],
    ["Centro de custos", groupName(filters.costCenterId)],
    ["Centro de lucros", groupName(filters.profitCenterId)],
    ["Unidade de negócios", groupName(filters.businessUnitId)],
    ["Fornecedor / cliente", filters.counterparty
      && (transactions.find(item => item.counterpartyKey === filters.counterparty)?.counterpartyName ?? "")],
    ["Origem", filters.origin && getOriginLabel(filters.origin)],
    ["Estado", filters.state === NO_STATE ? "Sem estado informado" : filters.state],
    ["Cidade", filters.city
      && (transactions.find(item => cityKey(item.counterpartyCity) === filters.city)?.counterpartyCity ?? "")]
  ];

  return [
    ["Período", `${formatReportDate(period.startDate)} a ${formatReportDate(period.endDate)}`],
    ["Tipo de movimentação", kinds[period.transactionType]],
    ...details.filter(([, value]) => value)
  ];
}

export function transactionsTable(
  transactions: ReportTransaction[],
  dimensions: BusinessDimension[]
): ReportTable {
  return {
    columns: [
      { label: "Data" },
      { label: "Descrição", isLong: true },
      { label: "Fornecedor / cliente", isLong: true },
      { label: "Conta / caixa" },
      { label: "Conta gerencial" },
      { label: "Origem" },
      { label: "Tipo" },
      { label: "Valor", isNumber: true }
    ],
    rows: transactions.map(item => {
      const groups = [item.costCenterId, item.profitCenterId, item.businessUnitId]
        .map(id => dimensions.find(dimension => dimension.id === id))
        .filter(dimension => dimension !== undefined)
        .map(dimension => `${DIMENSION_LABELS[dimension.kind].title}: ${dimension.name}`);

      return [
        formatReportDate(item.date),
        item.description,
        item.counterpartyName || "—",
        item.accountName,
        [item.managementAccountName || "—", ...groups],
        formatTransactionType(item.transactionType),
        item.type === "entrada" ? "Entrada" : "Saída",
        `${item.type === "entrada" ? "+" : "-"} ${formatCurrency(item.value)}`
      ];
    })
  };
}

type SeriesOptions = {
  firstColumn: string;
  showIncome: boolean;
  showExpense: boolean;
  totalIncome: number;
  totalExpense: number;
};

/** Tabela das torres e das curvas: um grupo (ou dia/mês) por linha. */
export function seriesTable(
  data: (GroupedBar | TimeBucket)[],
  { firstColumn, showIncome, showExpense, totalIncome, totalExpense }: SeriesOptions,
  showResult = false
): ReportTable {
  const values = (income: number, expense: number, result: string) => [
    ...(showIncome ? [formatCurrency(income)] : []),
    ...(showExpense ? [formatCurrency(expense)] : []),
    ...(showResult ? [result] : [])
  ];

  return {
    columns: [
      { label: firstColumn },
      ...(showIncome ? [{ label: "Entradas", isNumber: true }] : []),
      ...(showExpense ? [{ label: "Saídas", isNumber: true }] : []),
      ...(showResult ? [{ label: "Resultado acumulado", isNumber: true }] : [])
    ],
    rows: data
      // Dias sem movimento aparecem só no gráfico
      .filter(item => item.entradas !== 0 || item.saidas !== 0)
      .map(item => [
        "name" in item ? item.name : item.label,
        ...values(
          item.entradas,
          item.saidas,
          "resultadoAcumulado" in item ? formatCurrency(item.resultadoAcumulado) : ""
        )
      ]),
    footer: ["Total", ...values(totalIncome, totalExpense, "")]
  };
}

export function seriesLegend(showIncome: boolean, showExpense: boolean, showResult = false) {
  return [
    ...(showIncome ? [{ label: "Entradas", color: CHART_COLORS.entradas }] : []),
    ...(showExpense ? [{ label: "Saídas", color: CHART_COLORS.saidas }] : []),
    ...(showResult ? [{ label: "Resultado acumulado", color: CHART_COLORS.resultado }] : [])
  ];
}

export function pieTable(
  slices: PieSlice[],
  firstColumn: string,
  colorFor: (key: string) => string
): ReportTable {
  const total = slices.reduce((sum, slice) => sum + slice.value, 0);

  return {
    columns: [{ label: firstColumn }, { label: "Parte do total", isNumber: true }, { label: "Valor", isNumber: true }],
    rows: slices.map(slice => [
      slice.name, `${slice.percent.toLocaleString("pt-BR")}%`, formatCurrency(slice.value)
    ]),
    rowColors: slices.map(slice => colorFor(slice.key)),
    footer: ["Total", "", formatCurrency(total)]
  };
}
