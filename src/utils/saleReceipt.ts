import type { CashSale } from "../types/cashSale";
import type { Company } from "../types/company";

import { formatCurrency } from "./currency";
import { formatDocument } from "./document";
import { paymentLabel } from "./salePayment";

const FRAME_ID = "recibo-venda";

function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

function line(label: string, value: string, className = "") {
  return `<div class="line ${className}"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`;
}

function formatDate(date: string) {
  return date.split("-").reverse().join("/");
}

function companyHeader(company: Company) {
  const street = [company.street, company.address_number, company.neighborhood].filter(Boolean).join(", ");
  const city = [company.city, company.state].filter(Boolean).join(" - ");
  const tradeName = company.trade_name?.trim();

  return [
    `<h1>${escapeHtml(tradeName || company.name)}</h1>`,
    ...[
      tradeName && tradeName !== company.name ? company.name : "",
      company.document ? `${company.document.length === 11 ? "CPF" : "CNPJ"}: ${formatDocument(company.document)}` : "",
      street,
      city,
      company.phone ? `Tel.: ${company.phone}` : ""
    ].filter(Boolean).map(text => `<p>${escapeHtml(text)}</p>`)
  ].join("");
}

/** Recibo da venda em HTML, para bobina de 80 mm (72 mm de área impressa). */
export function buildSaleReceipt(sale: CashSale, company: Company) {
  const items = sale.items.map(item =>
    `<div class="item"><p>${escapeHtml(item.description)}</p>${
      line(`${item.quantity} x ${formatCurrency(item.unit_price)}`, formatCurrency(item.total))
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
<style>
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: 80mm; padding: 4mm; background: #fff; color: #000; font: 12px/1.35 Arial, Helvetica, sans-serif; }
  header, footer { text-align: center; }
  h1 { font-size: 15px; }
  h2 { font-size: 13px; }
  section { margin-top: 2.5mm; padding-top: 2.5mm; border-top: 1px dashed #000; }
  p { overflow-wrap: anywhere; }
  .line { display: flex; justify-content: space-between; gap: 3mm; }
  .line span:last-child { white-space: nowrap; }
  .item + .item { margin-top: 1.5mm; }
  .sub { padding-left: 3mm; font-size: 11px; }
  .total { font-size: 15px; font-weight: 700; }
</style>
</head>
<body>
<header>${companyHeader(company)}</header>
<section>
  <h2>RECIBO DE VENDA Nº ${sale.number}</h2>
  ${line("Data", new Date(sale.created_at).toLocaleString("pt-BR", { dateStyle: "short", timeStyle: "short" }))}
  <p>Cliente: ${escapeHtml(sale.client_name ?? "Consumidor final")}</p>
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
  document.getElementById(FRAME_ID)?.remove();

  const frame = document.createElement("iframe");
  frame.id = FRAME_ID;
  frame.title = "Recibo da venda";
  frame.style.cssText = "position:fixed;left:-9999px;top:0;width:80mm;height:200mm;border:0";
  frame.setAttribute("aria-hidden", "true");

  frame.onload = () => {
    const page = frame.contentDocument;

    if (!page || !frame.contentWindow) {
      return;
    }

    // Papel do tamanho do recibo: a bobina não sai com sobra em branco.
    // Nunca mais baixo que largo, para a impressora não virar a folha.
    const height = Math.ceil((page.body.getBoundingClientRect().height * 25.4) / 96) + 2;
    const style = page.createElement("style");
    style.textContent = `@page { size: 80mm ${Math.max(height, 90)}mm; margin: 0; }`;
    page.head.append(style);

    frame.contentWindow.focus();
    frame.contentWindow.print();
  };

  frame.srcdoc = buildSaleReceipt(sale, company);
  document.body.append(frame);
}
