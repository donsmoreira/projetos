import type { Company } from "../types/company";

import { BRAND_HEAD, BRAND_STYLE, withBrand } from "./printBrand";
import { A4_STYLE, companyHeader, escapeHtml, printHtml } from "./printPage";

/** Texto da célula; uma lista vira várias linhas dentro da mesma célula */
export type PrintCell = string | string[];

export type ReportDocument = {
  company: Company;
  title: string;
  /** Período e filtros usados: [nome, valor] */
  filters: [string, string][];
  /** Totais mostrados no alto: [nome, valor] */
  summary?: [string, string][];
  chart?: { svg: string; legend: { label: string; color: string }[]; isPie?: boolean };
  /** isLong: texto livre, pode quebrar no meio de uma palavra muito comprida */
  columns: { label: string; isNumber?: boolean; isLong?: boolean }[];
  rows: PrintCell[][];
  /** Cor de cada linha (a mesma do gráfico) */
  rowColors?: string[];
  /** Linha de totais no fim da tabela */
  footer?: PrintCell[];
  landscape?: boolean;
};

// As cores do gráfico no papel são sempre as do fundo branco, mesmo com a tela no modo escuro
const REPORT_STYLE = `
  :root {
    --chart-grid: #dddddd; --chart-axis: #999999; --chart-tick: #333333;
    --chart-surface: #ffffff; --chart-cursor: transparent; --text: #000000;
  }
  * { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  th.value { white-space: normal; }
  td { overflow-wrap: break-word; }
  td.long { overflow-wrap: anywhere; }
  tfoot { display: table-row-group; }
  tfoot td { border-top: 1px solid #000; font-weight: 700; }
  .filters { display: flex; flex-wrap: wrap; gap: 0.5mm 6mm; }
  .summary { display: flex; gap: 10mm; }
  .summary strong { display: block; font-size: 13px; }
  .chart svg { display: block; width: 100%; height: auto; max-height: 150mm; }
  .chart.pie svg { max-height: 90mm; }
  .legend { display: flex; justify-content: center; gap: 6mm; }
  .swatch { display: inline-block; width: 3mm; height: 3mm; margin-right: 1.5mm; }
  .legend + svg, table { margin-top: 2mm; }
  footer { margin-top: 4mm; font-size: 10px; }
`;

const swatch = (color: string) => `<span class="swatch" style="background:${escapeHtml(color)}"></span>`;

/** Relatório em HTML, para folha A4. */
export function buildReport(report: ReportDocument) {
  const { company, title, filters, summary, chart, columns, rows, rowColors, footer, landscape } = report;

  const cells = (row: PrintCell[], color?: string) => `<tr>${
    row.map((cell, index) =>
      `<td class="${columns[index].isNumber ? "value" : columns[index].isLong ? "long" : ""}">${
        index === 0 && color ? swatch(color) : ""
      }${[cell].flat().map(escapeHtml).join("<br>")}</td>`
    ).join("")
  }</tr>`;

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>${escapeHtml(title)}</title>
${BRAND_HEAD}
<style>${A4_STYLE}${REPORT_STYLE}${BRAND_STYLE}${landscape ? "@page { size: A4 landscape; } .chart svg { max-height: 90mm; }" : ""}</style>
</head>
<body>
${withBrand(`<header>${companyHeader(company)}</header>
<section>
  <h2>${escapeHtml(title)}</h2>
  <div class="filters">${
    filters.map(([name, value]) => `<p><b>${escapeHtml(name)}:</b> ${escapeHtml(value)}</p>`).join("")
  }</div>
</section>
${summary ? `<section class="summary">${
    summary.map(([name, value]) => `<p>${escapeHtml(name)}<strong>${escapeHtml(value)}</strong></p>`).join("")
  }</section>` : ""}
${chart ? `<section class="chart${chart.isPie ? " pie" : ""}">${
    chart.legend.length
      ? `<div class="legend">${chart.legend.map(item => `<span>${swatch(item.color)}${escapeHtml(item.label)}</span>`).join("")}</div>`
      : ""
  }${chart.svg}</section>` : ""}
<table>
  <thead><tr>${
    columns.map(column => `<th${column.isNumber ? ` class="value"` : ""}>${escapeHtml(column.label)}</th>`).join("")
  }</tr></thead>
  <tbody>${rows.map((row, index) => cells(row, rowColors?.[index])).join("")}</tbody>
  ${footer ? `<tfoot>${cells(footer)}</tfoot>` : ""}
</table>
<footer>Impresso em ${new Date().toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" })}</footer>
`)}
</body>
</html>`;
}

/** Abre a impressão do relatório em folha A4. */
export function printReport(report: ReportDocument) {
  printHtml(buildReport(report), report.title, "a4");
}
