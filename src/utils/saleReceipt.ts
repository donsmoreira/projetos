import type { CashSale } from "../types/cashSale";
import type { Company } from "../types/company";

import { formatCurrency } from "./currency";
import { documentKind, formatDocument } from "./document";
import { ROLL_STYLE, companyHeader, escapeHtml, printHtml, printLine as line } from "./printPage";
import { paymentLabel } from "./salePayment";
import { formatQuantity } from "./quantity";

function formatDate(date: string) {
  return date.split("-").reverse().join("/");
}

/** Recibo da venda em HTML, para bobina de 80 mm (72 mm de área impressa). */
export function buildSaleReceipt(sale: CashSale, company: Company) {
  const items = sale.items.map(item =>
    `<div class="item"><p>${escapeHtml(item.description)}</p>${
      line(`${formatQuantity(item.quantity)} x ${formatCurrency(item.unit_price)}`, formatCurrency(item.total))
    }</div>`
  ).join("");

  const payments = sale.payments.map(payment => {
    const label = paymentLabel({
      method: payment.method,
      brand: payment.card_brand,
      installments: payment.installments
    });

    const details = payment.method === "dinheiro" && payment.change_amount > 0
      ? line("Valor recebido", formatCurrency(payment.received_amount ?? 0), "sub")
        + line("Troco", formatCurrency(payment.change_amount), "sub")
      : (payment.parcels ?? []).map((parcel, index) =>
        line(`${index + 1}ª - ${formatDate(parcel.due_date)}`, formatCurrency(parcel.amount), "sub")
      ).join("");

    return line(label, formatCurrency(payment.amount)) + details;
  }).join("");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Recibo venda ${sale.number}</title>
<style>${ROLL_STYLE}</style>
</head>
<body>
<header>${companyHeader(company)}</header>
<section>
  <h2>RECIBO DE VENDA Nº ${sale.number}</h2>
  ${line("Data", new Date(sale.created_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}
  <p>Cliente: ${escapeHtml(sale.client_name ?? "Consumidor final")}</p>${
    sale.client_document
      ? `\n  <p>${documentKind(sale.client_document) === "cnpj" ? "CNPJ" : "CPF"}: ${formatDocument(sale.client_document)}</p>`
      : ""}
</section>
<section>${items}</section>
<section>
  ${sale.discount > 0 ? line("Subtotal", formatCurrency(sale.subtotal)) + line("Desconto", `- ${formatCurrency(sale.discount)}`) : ""}
  ${line("TOTAL", formatCurrency(sale.total), "total")}
</section>
<section><h2>Pagamento</h2>${payments}</section>
<section><footer><p>Obrigado pela preferência!</p><p>Este recibo não é documento fiscal.</p></footer></section>
</body>
</html>`;
}

/** Abre a janela de impressão do navegador com o recibo, sem sair da tela. */
export function printSaleReceipt(sale: CashSale, company: Company) {
  printHtml(buildSaleReceipt(sale, company), "Recibo da venda", "80mm");
}
