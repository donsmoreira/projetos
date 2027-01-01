import type { BankTransaction } from "../types/bankAccount";
import type { CashReceipt } from "../types/cashReceipt";
import type { CashSale, CashSalePayment, SalePaymentMethod } from "../types/cashSale";
import type { CashSession } from "../types/cashSession";
import type { Company } from "../types/company";

import { formatCurrency } from "./currency";
import { BRAND_HEAD, BRAND_STYLE, withBrand } from "./printBrand";
import { A4_STYLE, ROLL_STYLE, companyHeader, escapeHtml, printHtml, printLine } from "./printPage";
import type { PrintFormat } from "./printPage";
import { METHOD_LABELS, RECEIPT_LABELS, RECEIPT_METHODS, paymentLabel, toCents } from "./salePayment";
import { formatQuantity } from "./quantity";

export type CashClosing = {
  company: Company;
  cashName: string;
  session: CashSession;
  openedBy: string;
  closedBy: string;
  sales: CashSale[];
  /** Recebimentos de crediário do turno */
  receipts: CashReceipt[];
  /** Movimentações do caixa neste turno */
  transactions: BankTransaction[];
};

const METHODS = Object.keys(METHOD_LABELS) as SalePaymentMethod[];

const money = (cents: number) => formatCurrency(cents / 100);
const sumCents = (values: number[]) => values.reduce((sum, value) => sum + toCents(value), 0);

function formatDay(value: string) {
  return new Date(value).toLocaleDateString("pt-BR");
}

function formatTime(value: string) {
  return new Date(value).toLocaleTimeString("pt-BR", { hour: "2-digit", minute: "2-digit" });
}

function formatMoment(value: string | null | undefined) {
  return value ? `${formatDay(value)} ${formatTime(value)}` : "—";
}

function clientName(sale: CashSale) {
  return sale.client_name ?? "Consumidor final";
}

function serviceNames(sale: CashSale) {
  return sale.items.map(item => `${formatQuantity(item.quantity)}x ${item.description}`);
}

function label(payment: Pick<CashSalePayment, "method" | "card_brand" | "installments">) {
  return paymentLabel({
    method: payment.method,
    brand: payment.card_brand,
    installments: payment.installments
  });
}

/** Junta os números do turno. Vendas canceladas e recebimentos estornados ficam fora dos totais. */
function summarize({ session, sales, receipts, transactions }: CashClosing) {
  const ordered = [...sales].sort((a, b) => a.number - b.number);
  const finished = ordered.filter(sale => sale.status === "finalizada");
  const canceled = ordered.filter(sale => sale.status === "cancelada");

  const methods = METHODS.map(method => {
    const entries = finished.flatMap(sale =>
      sale.payments.filter(payment => payment.method === method).map(payment => ({ sale, payment }))
    );

    return { method, entries, total: sumCents(entries.map(entry => entry.payment.amount)) };
  });

  const received = receipts
    .filter(receipt => receipt.status === "ativo")
    .sort((a, b) => a.created_at.localeCompare(b.created_at));
  const receiptMethods = RECEIPT_METHODS.map(method => ({
    method,
    total: sumCents(received.filter(receipt => receipt.method === method).map(receipt => receipt.amount))
  }));
  const receivedTotal = sumCents(received.map(receipt => receipt.amount));
  const sold = sumCents(finished.map(sale => sale.total));
  const soldOnCredit = methods.find(item => item.method === "crediario")?.total ?? 0;

  // O que a abertura e o fechamento lançaram aparece nas linhas próprias deles
  const moves = transactions.filter(row =>
    row.reference_type !== "cash_opening" && row.reference_type !== "cash_closing"
  );
  const manual = moves.filter(row => row.transaction_type === "manual");
  const supplies = manual.filter(row => row.value > 0);
  const withdrawals = manual.filter(row => row.value < 0);
  const typeTotal = (type: string) =>
    sumCents(moves.filter(row => row.transaction_type === type).map(row => row.value));

  const cashSales = methods.find(item => item.method === "dinheiro")?.total ?? 0;
  const cashReceipts = receiptMethods.find(item => item.method === "dinheiro")?.total ?? 0;
  const drawer = {
    opening: toCents(session.opening_counted),
    sales: cashSales,
    creditReceipts: cashReceipts,
    // Contas recebidas neste caixa pela tela Contas a Receber
    otherReceipts: typeTotal("receivable_receipt") - cashSales - cashReceipts,
    supplies: sumCents(supplies.map(row => row.value)),
    withdrawals: sumCents(withdrawals.map(row => row.value)),
    transfers: typeTotal("transfer"),
    payments: typeTotal("payable_payment")
  };
  const known = Object.values(drawer).reduce((sum, value) => sum + value, 0);

  return {
    finished,
    canceled,
    methods,
    supplies,
    withdrawals,
    drawer,
    other: toCents(session.closing_expected ?? 0) - known,
    sold,
    received,
    receiptMethods,
    receivedTotal,
    // Crediário vendido ainda não é dinheiro que entrou
    collected: sold - soldOnCredit + receivedTotal
  };
}

type Summary = ReturnType<typeof summarize>;

function methodLines({ methods, sold }: Summary) {
  return methods.map(({ method, total }) => printLine(METHOD_LABELS[method], money(total))).join("")
    + printLine("TOTAL VENDIDO", money(sold), "total");
}

function receiptLines({ receiptMethods, receivedTotal, collected }: Summary) {
  return receiptMethods.map(({ method, total }) => printLine(RECEIPT_LABELS[method], money(total))).join("")
    + printLine("TOTAL REC. CREDIÁRIO", money(receivedTotal), "total")
    + `<h2>Vendas + rec. crediário</h2>`
    + printLine("TOTAL RECEBIDO NO TURNO", money(collected), "total")
    + "<p>Sem as vendas no crediário, que ainda vão ser pagas.</p>";
}

function receiptsA4(receipts: CashReceipt[]) {
  return table(
    ["Data", "Hora", "Forma", "Cliente", "Contas", "Valor"],
    receipts.map(receipt => [
      formatDay(receipt.created_at),
      formatTime(receipt.created_at),
      label(receipt),
      receipt.client_name,
      receipt.entries.map(entry => `${entry.description}: ${formatCurrency(entry.amount)}`),
      formatCurrency(receipt.amount)
    ])
  );
}

function receiptsRoll(receipts: CashReceipt[]) {
  return receipts.map(receipt => `<div class="item">${
    printLine(label(receipt), formatCurrency(receipt.amount), "strong")
  }<p>${formatMoment(receipt.created_at)}</p><p>Cliente: ${escapeHtml(receipt.client_name)}</p>${
    receipt.entries.map(entry => printLine(entry.description, formatCurrency(entry.amount), "sub")).join("")
  }</div>`).join("");
}

function drawerLines(session: CashSession, { drawer, other }: Summary) {
  const difference = session.closing_difference ?? 0;
  const optional = (text: string, cents: number) => (cents ? printLine(text, money(cents)) : "");

  return printLine("Troco da abertura", money(drawer.opening))
    + printLine("Vendas em dinheiro", money(drawer.sales))
    + optional(RECEIPT_LABELS.dinheiro, drawer.creditReceipts)
    + optional("Outras contas recebidas em dinheiro", drawer.otherReceipts)
    + printLine("Suprimentos", money(drawer.supplies))
    + printLine("Sangrias", money(drawer.withdrawals))
    + optional("Transferências", drawer.transfers)
    + optional("Contas pagas em dinheiro", drawer.payments)
    + optional("Outras movimentações", other)
    + printLine("Esperado", formatCurrency(session.closing_expected ?? 0), "total")
    + (session.closing_counted === null
      ? printLine("Contado", "não informado")
      : printLine("Contado", formatCurrency(session.closing_counted))
        + printLine(
          difference === 0 ? "Diferença" : difference > 0 ? "Diferença (sobra)" : "Diferença (falta)",
          formatCurrency(difference)
        ))
    + optional("Enviado para a retaguarda", toCents(session.to_backoffice))
    + optional("Depositado no banco", toCents(session.to_bank))
    + (session.reserve === null ? "" : printLine("Fica no caixa", formatCurrency(session.reserve), "total"));
}

function movementSection(title: string, rows: BankTransaction[], cents: number) {
  return `<section><h2>${title}</h2>${
    rows.map(row => printLine(`${formatMoment(row.created_at)} - ${row.description}`, formatCurrency(row.value))).join("")
    || `<p>Nenhum lançamento.</p>`
  }${printLine("Total", money(cents), "total")}</section>`;
}

/** Linhas da tabela A4: cada célula pode ter várias linhas de texto. */
function table(headers: string[], rows: (string | string[])[][]) {
  const last = headers.length - 1;
  const cell = (value: string | string[]) => [value].flat().map(escapeHtml).join("<br>");

  return `<table><thead><tr>${
    headers.map((text, index) => `<th${index === last ? ` class="value"` : ""}>${text}</th>`).join("")
  }</tr></thead><tbody>${
    rows.map(row => `<tr>${
      row.map((value, index) =>
        `<td class="${index === last ? "value" : index < 3 ? "fixed" : ""}">${cell(value)}</td>`
      ).join("")
    }</tr>`).join("")
  }</tbody></table>`;
}

function saleCells(sale: CashSale) {
  return [String(sale.number), formatDay(sale.created_at), formatTime(sale.created_at), clientName(sale)];
}

function salesA4(sales: CashSale[]) {
  return table(
    ["Nº", "Data", "Hora", "Cliente", "Serviço", "Forma", "Valor"],
    sales.map(sale => [
      ...saleCells(sale),
      sale.discount > 0
        ? [...serviceNames(sale), `Desconto: ${formatCurrency(sale.discount)}`]
        : serviceNames(sale),
      sale.payments.map(payment => `${label(payment)}: ${formatCurrency(payment.amount)}`),
      formatCurrency(sale.total)
    ])
  );
}

function salesRoll(sales: CashSale[]) {
  return sales.map(sale => `<div class="item">${
    printLine(`Venda nº ${sale.number}`, formatCurrency(sale.total), "strong")
  }<p>${formatMoment(sale.created_at)}</p><p>Cliente: ${escapeHtml(clientName(sale))}</p>${
    serviceNames(sale).map(text => `<p>${escapeHtml(text)}</p>`).join("")
  }${
    sale.discount > 0 ? printLine("Desconto", `- ${formatCurrency(sale.discount)}`, "sub") : ""
  }${
    sale.payments.map(payment => printLine(label(payment), formatCurrency(payment.amount), "sub")).join("")
  }</div>`).join("");
}

function methodDetails({ method, entries, total }: Summary["methods"][number], isA4: boolean) {
  const details = isA4
    ? table(
      ["Nº", "Data", "Hora", "Cliente", "Serviço", "Forma", "Valor"],
      entries.map(({ sale, payment }) => [
        ...saleCells(sale), serviceNames(sale), label(payment), formatCurrency(payment.amount)
      ])
    )
    : entries.map(({ sale, payment }) => `<div class="item">${
      printLine(`Nº ${sale.number} - ${formatMoment(sale.created_at)}`, formatCurrency(payment.amount))
    }<p class="sub">${escapeHtml(clientName(sale))}</p><p class="sub">${
      escapeHtml(serviceNames(sale).join(", "))
    }</p>${
      label(payment) === METHOD_LABELS[method] ? "" : `<p class="sub">${escapeHtml(label(payment))}</p>`
    }</div>`).join("");

  return `<h3>${METHOD_LABELS[method]}</h3>${details}${
    printLine(`Total ${METHOD_LABELS[method]}`, money(total), "total")
  }`;
}

/** Fechamento de caixa (ou a conferência antes de fechar) em HTML, para bobina de 80 mm ou folha A4. */
export function buildCashClosing(closing: CashClosing, format: PrintFormat) {
  const { company, cashName, session, openedBy, closedBy } = closing;
  const summary = summarize(closing);
  const { finished, canceled, methods, supplies, withdrawals, drawer, sold, received, receivedTotal } = summary;
  const isA4 = format === "a4";
  const salesList = isA4 ? salesA4 : salesRoll;
  const usedMethods = methods.filter(item => item.entries.length > 0);

  const totals = `<div><h2>Vendas por forma de pagamento</h2>${methodLines(summary)}</div>`;
  const receiptTotals = `<div><h2>Recebimento de crediário</h2>${receiptLines(summary)}</div>`;
  const drawerTotals = `<div><h2>Dinheiro no caixa</h2>${drawerLines(session, summary)}</div>`;

  const head = `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Fechamento de caixa ${escapeHtml(cashName)}</title>
${isA4 ? BRAND_HEAD : ""}
<style>${isA4 ? A4_STYLE + BRAND_STYLE : `${ROLL_STYLE}
  h3 { margin-top: 2.5mm; font-size: 12px; }
  .total { font-size: 12px; }
  .strong { font-weight: 700; }`}</style>
</head>`;

  const content = `<header>${companyHeader(company)}</header>
<section>
  <h2>FECHAMENTO DE CAIXA</h2>
  <p>Caixa: ${escapeHtml(cashName)}</p>
  <p>Abertura: ${formatMoment(session.opened_at)}${openedBy ? ` - ${escapeHtml(openedBy)}` : ""}</p>
  ${session.closed_at
    ? `<p>Fechamento: ${formatMoment(session.closed_at)}${closedBy ? ` - ${escapeHtml(closedBy)}` : ""}</p>`
    : `<p>Conferência antes de fechar, impressa em ${formatMoment(new Date().toISOString())}</p>`}
  ${session.closing_notes ? `<p>Observação: ${escapeHtml(session.closing_notes)}</p>` : ""}
</section>
${isA4
    ? `<section class="columns">${totals}${receiptTotals}${drawerTotals}</section>`
    : `<section>${totals}</section><section>${receiptTotals}</section><section>${drawerTotals}</section>`}
${movementSection("Suprimentos", supplies, drawer.supplies)}
${movementSection("Sangrias", withdrawals, drawer.withdrawals)}
<section><h2>Vendas (${finished.length})</h2>${finished.length ? salesList(finished) : "<p>Nenhuma venda neste turno.</p>"}</section>
${canceled.length ? `<section><h2>Vendas canceladas (fora dos totais)</h2>${salesList(canceled)}</section>` : ""}
<section><h2>Recebimentos de crediário (${received.length})</h2>${
    received.length
      ? (isA4 ? receiptsA4 : receiptsRoll)(received) + printLine("Total", money(receivedTotal), "total")
      : "<p>Nenhum recebimento de crediário neste turno.</p>"
  }</section>
<section>
  <h2>Vendas detalhadas por forma de pagamento</h2>
  ${usedMethods.map(item => methodDetails(item, isA4)).join("")}
  ${printLine("TOTAL DAS VENDAS", money(sold), "total")}
</section>`;

  return `${head}
<body>
${isA4 ? withBrand(content) : content}
</body>
</html>`;
}

export function printCashClosing(closing: CashClosing, format: PrintFormat) {
  printHtml(buildCashClosing(closing, format), "Fechamento de caixa", format);
}
