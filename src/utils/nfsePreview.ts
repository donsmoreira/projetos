import type { Client } from "../types/client";
import type { Company } from "../types/company";
import { SPECIAL_TAX_REGIME_LABELS } from "../types/company";
import { ISS_IMMUNITY_TYPES, ISS_TAXATION_LABELS } from "../types/service";
import type { ServiceInvoice } from "../types/serviceInvoice";

import { formatCep, formatCityState } from "./address";
import { formatCurrency } from "./currency";
import { formatDocument } from "./document";
import { formatDateBR } from "./entryBatch";
import { approxTaxMissing, SIMPLES_STATUS_LABELS, simplesStatus } from "./nfseRules";
import { A4_STYLE, escapeHtml, printHtml, printLine as line } from "./printPage";
import { formatNationalCode, formatNbs, formatPercent } from "./serviceFormat";
import { taxFieldsFromRow } from "./serviceTax";

const PREVIEW_STYLE = `
  header { padding: 3mm; border: 2px solid #b45309; }
  header strong { display: block; margin-top: 1mm; color: #b45309; font-size: 13px; }
  .field { min-width: 0; padding: 0.6mm 0; overflow-wrap: anywhere; }
  .field b { display: block; color: #555; font-size: 9px; font-weight: 400; text-transform: uppercase; }
  .wide { grid-column: 1 / -1; }
  .description { white-space: pre-wrap; overflow-wrap: anywhere; }
  .total { margin-top: 1mm; padding-top: 1.5mm; font-size: 14px; }
  footer { margin-top: 5mm; text-align: center; }
  section { break-inside: avoid; }
  .long { break-inside: auto; }
  .watermark {
    position: fixed; inset: 0; z-index: 1;
    display: flex; align-items: center; justify-content: center;
    color: rgba(180, 83, 9, 0.13); font-size: 60px; font-weight: 700; line-height: 1.2; text-align: center;
    transform: rotate(-35deg); pointer-events: none;
  }
  @media screen { body { padding: 6mm; } }
  @media screen and (max-width: 520px) {
    body { padding: 3mm; }
    .columns { grid-template-columns: 1fr; }
    .line span:last-child { white-space: normal; text-align: right; }
    .watermark { font-size: 34px; }
  }
`;

function field(label: string, value: string | null | undefined, wide = false) {
  return `<div class="field${wide ? " wide" : ""}"><b>${escapeHtml(label)}</b>${escapeHtml(value?.trim() || "—")}</div>`;
}

function address(place: Company | Client) {
  return [
    [place.street, place.address_number, place.complement, place.neighborhood].filter(Boolean).join(", "),
    place.zip_code ? `CEP ${formatCep(place.zip_code)}` : ""
  ].filter(Boolean).join(" - ");
}

/** ISS da nota: a alíquota e o valor só aparecem quando são conhecidos antes da emissão */
function issLines(invoice: ServiceInvoice, company: Company) {
  if (invoice.iss_taxation !== "tributavel") {
    const immunity = ISS_IMMUNITY_TYPES.find(([code]) => code === invoice.iss_immunity_type)?.[1];
    return line("ISS", ISS_TAXATION_LABELS[invoice.iss_taxation]) + (immunity ? line("Tipo de imunidade", immunity) : "");
  }

  const insideSimples = company.tax_regime === "simples_mei"
    || (company.tax_regime === "simples" && company.simples_tax_mode === 1 && !invoice.iss_withheld);

  if (insideSimples) {
    return line("ISS", "Recolhido pelo Simples Nacional");
  }

  if (invoice.iss_rate === null) {
    return line("ISS", "Calculado na emissão, com a alíquota da prefeitura");
  }

  return line("Alíquota do ISS", formatPercent(invoice.iss_rate))
    + line(invoice.iss_withheld ? "ISS retido pelo tomador" : "ISS (não retido)", formatCurrency(invoice.iss_amount));
}

function federalLines(invoice: ServiceInvoice) {
  return ([
    ["PIS", invoice.pis_amount, invoice.pis_withheld],
    ["COFINS", invoice.cofins_amount, invoice.cofins_withheld],
    ["CSLL", invoice.csll_amount, invoice.csll_withheld],
    ["IRRF", invoice.irrf_amount, true],
    ["INSS", invoice.inss_amount, true]
  ] as [string, number, boolean][])
    .filter(([, amount]) => amount > 0)
    .map(([label, amount, withheld]) => line(`${label} ${withheld ? "(retido)" : "(não retido)"}`, formatCurrency(amount)))
    .join("");
}

function approxTaxText(invoice: ServiceInvoice, company: Company) {
  const taxes = taxFieldsFromRow(invoice);

  // Incompleto ou de um tipo que a empresa não pode usar: não mostra número errado ao cliente
  if (approxTaxMissing(taxes, simplesStatus(company))) return "";

  switch (taxes.approxTaxType) {
    case "simples":
      return `${formatPercent(taxes.simplesRate)} (Simples Nacional)`;
    case "percentual":
      return `Federal ${formatPercent(taxes.approxTaxFederal)} · Estadual ${formatPercent(taxes.approxTaxState)} · Municipal ${formatPercent(taxes.approxTaxMunicipal)}`;
    case "valor":
      return `Federal ${formatCurrency(taxes.approxTaxFederalAmount)} · Estadual ${formatCurrency(taxes.approxTaxStateAmount)} · Municipal ${formatCurrency(taxes.approxTaxMunicipalAmount)}`;
    default:
      return "";
  }
}

/** Prévia da NFS-e em folha A4, para o cliente conferir antes da emissão. Não é documento fiscal. */
export function buildInvoicePreview(invoice: ServiceInvoice, company: Company, client: Client | null) {
  const status = simplesStatus(company);
  const specialRegime = company.special_tax_regime ?? "nenhum";
  const sendsIm = company.nfse_send_im !== false && company.municipal_registration?.trim();
  const approx = approxTaxText(invoice, company);

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prévia da nota - ${escapeHtml(client?.name ?? "cliente")}</title>
<style>${A4_STYLE}${PREVIEW_STYLE}</style>
</head>
<body>
<div class="watermark">PRÉVIA<br>SEM VALOR FISCAL</div>
<header>
  <h1>PRÉVIA DA NOTA DE SERVIÇO</h1>
  <strong>SEM VALOR FISCAL - DOCUMENTO PARA CONFERÊNCIA</strong>
</header>
<section class="columns">
  ${field("Número da NFS-e", "Gerado só na emissão")}
  ${field("Data prevista de emissão", formatDateBR(invoice.issue_date))}
  ${field("Competência (data do serviço)", formatDateBR(invoice.competence_date))}
  ${field("Cidade onde o serviço foi feito", formatCityState(invoice.service_city, invoice.service_state))}
</section>
<section>
  <h2>Prestador do serviço</h2>
  <div class="columns">
    ${field("Nome / razão social", company.name)}
    ${field("CPF / CNPJ", formatDocument(company.document))}
    ${field("Endereço", address(company))}
    ${field("Cidade", formatCityState(company.city, company.state))}
    ${field("Telefone", company.phone)}
    ${field("E-mail", company.email)}
    ${field("Simples Nacional", status ? SIMPLES_STATUS_LABELS[status] : "")}
    ${sendsIm ? field("Inscrição municipal", company.municipal_registration) : ""}
    ${specialRegime !== "nenhum" ? field("Regime especial de tributação", SPECIAL_TAX_REGIME_LABELS[specialRegime]) : ""}
  </div>
</section>
<section>
  <h2>Tomador do serviço (cliente)</h2>
  <div class="columns">
    ${field("Nome / razão social", client?.name ?? invoice.clients?.name)}
    ${field("CPF / CNPJ", formatDocument(client?.document))}
    ${field("Endereço", client ? address(client) : "")}
    ${field("Cidade", client ? formatCityState(client.city, client.state) : "")}
    ${field("Telefone", client?.phone)}
    ${field("E-mail", client?.email)}
    ${client?.municipal_registration ? field("Inscrição municipal", client.municipal_registration) : ""}
  </div>
</section>
<section class="long">
  <h2>Serviço prestado</h2>
  <p class="description">${escapeHtml(invoice.description)}</p>
  <div class="columns">
    ${field("Código de tributação nacional", formatNationalCode(invoice.national_tax_code))}
    ${invoice.municipal_tax_code ? field("Código de tributação municipal", invoice.municipal_tax_code) : ""}
    ${invoice.nbs_code ? field("Código NBS", formatNbs(invoice.nbs_code)) : ""}
  </div>
</section>
<section>
  <h2>Valores</h2>
  ${line("Valor do serviço", formatCurrency(invoice.amount))}
  ${invoice.unconditional_discount > 0 ? line("Desconto", `- ${formatCurrency(invoice.unconditional_discount)}`) : ""}
  ${invoice.deductions > 0 ? line("Deduções da base de cálculo", formatCurrency(invoice.deductions)) : ""}
  ${line("Base de cálculo", formatCurrency(invoice.tax_base))}
  ${issLines(invoice, company)}
  ${federalLines(invoice)}
  ${line("VALOR LÍQUIDO DA NOTA", formatCurrency(invoice.net_amount), "total")}
  ${approx ? `<p>Tributos aproximados (Lei 12.741/2012): ${escapeHtml(approx)}</p>` : ""}
</section>
${invoice.notes ? `<section class="long"><h2>Informações complementares</h2><p class="description">${escapeHtml(invoice.notes)}</p></section>` : ""}
<footer>
  <p><b>Esta prévia não é nota fiscal.</b> Confira os dados e avise se algo precisar ser corrigido antes da emissão.</p>
</footer>
</body>
</html>`;
}

/** Abre a janela de impressão, onde dá para escolher "Salvar como PDF". */
export function printInvoicePreview(html: string) {
  printHtml(html, "Prévia da nota de serviço", "a4");
}
