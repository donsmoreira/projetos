import type { Company } from "../types/company";
import type { PsychReceipt } from "../types/psychology";
import { PAYMENT_METHOD_LABELS } from "../types/serviceInvoice";

import { amountInWords } from "./amountInWords";
import { formatCurrency } from "./currency";
import { formatDocument } from "./document";
import { A4_STYLE, companyHeader, escapeHtml, printHtml } from "./printPage";

const STYLE = `
  ${A4_STYLE}
  body { font-size: 13px; line-height: 1.6; }
  .receipt-top { display: flex; justify-content: space-between; align-items: center; margin-top: 8mm; padding: 3mm 0; border-top: 1px solid #000; border-bottom: 1px solid #000; }
  .receipt-top strong { font-size: 18px; }
  .receipt-text { margin-top: 10mm; text-align: justify; }
  .receipt-date { margin-top: 10mm; text-align: right; }
  .receipt-sign { width: 90mm; margin: 22mm auto 0; padding-top: 2mm; border-top: 1px solid #000; text-align: center; }
  footer { margin-top: 14mm; color: #444; font-size: 11px; text-align: center; }
`;

const formatDate = (date: string) => date.slice(0, 10).split("-").reverse().join("/");

function reasonText(receipt: PsychReceipt) {
  const dates = receipt.session_dates.map(formatDate);

  if (receipt.package_sessions) {
    const count = receipt.package_sessions;
    const text = `pacote de ${count} ${count === 1 ? "atendimento psicológico" : "atendimentos psicológicos"}`;

    // Venda do Caixa com pacote e sessões avulsas juntos
    return dates.length > 0 ? `${text} e a ${sessionsText(dates)}` : text;
  }

  return sessionsText(dates);
}

function sessionsText(dates: string[]) {
  if (dates.length <= 1) return `atendimento psicológico${dates.length ? ` de ${dates[0]}` : ""}`;
  return `${dates.length} atendimentos psicológicos, de ${dates.slice(0, -1).join(", ")} e ${dates[dates.length - 1]}`;
}

/** ", parcela 2 de 3" e a forma de pagamento, quando houver */
function paymentText(receipt: PsychReceipt) {
  const method = receipt.payment_method;
  const count = receipt.installments ?? 1;

  // Crediário é o combinado, não a forma como a parcela foi paga
  if (method === "crediario") return count > 1 && receipt.installment ? `, parcela ${receipt.installment} de ${count}` : "";
  if (!method) return "";

  return `. Forma de pagamento: ${PAYMENT_METHOD_LABELS[method]}${method === "credito" && count > 1 ? ` em ${count} vezes` : ""}`;
}

/** Recibo simples de atendimento, em folha A4. Não é documento fiscal. */
export function buildPsychReceipt(receipt: PsychReceipt, company: Company) {
  const document = receipt.client_document?.trim();
  const professional = receipt.professional;
  const place = [company.city, company.state].filter(Boolean).join(" - ");

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<title>Recibo ${receipt.number}</title>
<style>${STYLE}</style>
</head>
<body>
<header>${companyHeader(company)}</header>
<div class="receipt-top"><strong>RECIBO Nº ${receipt.number}</strong><strong>${escapeHtml(formatCurrency(receipt.amount))}</strong></div>
<p class="receipt-text">Recebemos de <strong>${escapeHtml(receipt.client_name)}</strong>${
  receipt.guardian_name ? ` (responsável: ${escapeHtml(receipt.guardian_name)})` : ""
}${
  document ? `, CPF/CNPJ ${escapeHtml(formatDocument(document))},` : ""
} a importância de <strong>${
  escapeHtml(formatCurrency(receipt.amount))
}</strong> (${escapeHtml(amountInWords(receipt.amount))}), em ${formatDate(receipt.received_on)}, referente a ${
  escapeHtml(reasonText(receipt))
}${receipt.partial ? " (pagamento de parte do valor)" : ""}${escapeHtml(paymentText(receipt))}.</p>
<p class="receipt-date">${escapeHtml([place, formatDate(receipt.received_on)].filter(Boolean).join(", "))}</p>
<div class="receipt-sign">${
  professional
    ? [
        `<strong>${escapeHtml(professional.name)}</strong>`,
        professional.crp ? escapeHtml(`Psicólogo(a) · CRP ${professional.crp}`) : "",
        professional.document ? escapeHtml(`CPF ${formatDocument(professional.document)}`) : ""
      ].filter(Boolean).join("<br>")
    : escapeHtml(company.name)
}</div>
<footer>Este recibo não é documento fiscal.</footer>
</body>
</html>`;
}

export function printPsychReceipt(receipt: PsychReceipt, company: Company) {
  printHtml(buildPsychReceipt(receipt, company), `Recibo ${receipt.number}`, "a4");
}
