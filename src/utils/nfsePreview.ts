import type { Client } from "../types/client";
import type { Company, SpecialTaxRegime } from "../types/company";
import { ISS_IMMUNITY_TYPES } from "../types/service";
import type { IssTaxation } from "../types/service";
import type { ServiceInvoice } from "../types/serviceInvoice";

import { formatCep } from "./address";
import { formatCurrency } from "./currency";
import { formatDocument } from "./document";
import { formatDateBR } from "./entryBatch";
import { approxTaxMissing, ibsCbsTaxed, simplesStatus } from "./nfseRules";
import { escapeHtml, printHtml } from "./printPage";
import { formatNationalCode, formatNbs, formatPercent } from "./serviceFormat";
import { pisCofinsRetentionCode, taxFieldsFromRow } from "./serviceTax";

/**
 * Prévia no layout do portal nacional: DANFSe v2.1, Anexo I da Nota Técnica
 * SE/CGNFS-e nº 008 (v1.03, 02/12/2026). Medidas, ordem dos blocos, rótulos e
 * tamanhos de letra são os da nota técnica. Diferenças de propósito, para
 * ninguém confundir com a nota emitida: a marca "PRÉVIA", sem QR Code e sem
 * chave de acesso.
 */

/** O que só existe, ou só é calculado, quando o portal autoriza a nota */
const LATER = "Na emissão";
const NONE = "-";

/** Textos dos códigos como o portal imprime */
const SIMPLES_TEXT = {
  1: "Não Optante",
  2: "Optante - Microempreendedor Individual (MEI)",
  3: "Optante - Microempresa ou Empresa de Pequeno Porte (ME/EPP)"
};
const SIMPLES_MODE_TEXT = {
  1: "Regime de apuração dos tributos federais e municipal pelo SN",
  2: "Regime de apuração dos tributos federais pelo SN e ISSQN por fora do SN",
  3: "Regime de apuração dos tributos federais e municipal por fora do SN"
};
const TAXATION_TEXT: Record<IssTaxation, string> = {
  tributavel: "Operação tributável",
  imunidade: "Imunidade",
  exportacao: "Exportação de serviço",
  nao_incidencia: "Não Incidência"
};
const REGIME_TEXT: Record<SpecialTaxRegime, string> = {
  nenhum: "Nenhum",
  cooperativa: "Ato Cooperado (Cooperativa)",
  estimativa: "Estimativa",
  microempresa_municipal: "Microempresa Municipal",
  notario_registrador: "Notário ou Registrador",
  profissional_autonomo: "Profissional Autônomo",
  sociedade_profissionais: "Sociedade de Profissionais"
};
const RETENTION_TEXT: Record<number, string> = {
  0: "PIS/COFINS/CSLL Não Retidos",
  3: "PIS/COFINS/CSLL Retidos",
  4: "PIS/COFINS Retidos, CSLL Não Retido",
  5: "PIS Retido, COFINS/CSLL Não Retido",
  6: "COFINS Retido, PIS/CSLL Não Retido",
  7: "PIS Não Retido, COFINS/CSLL Retidos",
  8: "PIS/COFINS Não Retidos, CSLL Retido",
  9: "COFINS Não Retido, PIS/CSLL Retidos"
};

const STYLE = `
  @page { size: A4 portrait; margin: 0; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  html { -webkit-print-color-adjust: exact; print-color-adjust: exact; }
  body { width: 210mm; background: #fff; color: #000; font: 7pt/1.2 "Microsoft Sans Serif", Arial, Helvetica, sans-serif; }
  .sheet {
    display: flex; flex-direction: column;
    width: 206mm; min-height: 292mm; margin: 2mm; padding: 0.7mm;
    border: 1pt solid #000; box-decoration-break: clone; -webkit-box-decoration-break: clone;
  }
  .row { display: grid; grid-template-columns: repeat(4, 25%); }
  .block { border-top: 0.5pt solid #000; break-inside: avoid; }
  .cell { min-width: 0; min-height: 6.45mm; padding: 0.6mm 0.5mm 0.3mm; overflow-wrap: anywhere; }
  .cell b, .label { display: block; font: 700 6pt/1.2 Arial, Helvetica, sans-serif; }
  .title { font: 700 7pt/1.2 Arial, Helvetica, sans-serif; }
  .s2 { grid-column: span 2; }
  .s4 { grid-column: 1 / -1; }
  .shade { background: #f2f2f2; }
  .strong { font-family: Arial, Helvetica, sans-serif; font-weight: 700; }
  .later { color: #666; font-style: italic; }
  .fixed { padding: 0.5mm; }
  .text { padding: 0.3mm 0.5mm 1mm; white-space: pre-wrap; overflow-wrap: anywhere; }
  .long { break-inside: auto; }
  .head { min-height: 11.6mm; }
  .brand { padding: 1.2mm 1.5mm; font: 400 6pt/1.2 Arial, Helvetica, sans-serif; }
  .brand strong { display: block; font-size: 17pt; line-height: 1; }
  .center { grid-column: span 2; padding-top: 0.5mm; font: 700 9pt/1.15 Arial, Helvetica, sans-serif; text-align: center; }
  .center span { color: #f00; }
  .origin { padding: 0.4mm 0.5mm; font-size: 6pt; }
  .origin p:first-child { min-height: 6.4mm; font-size: 8pt; }
  .ident { display: grid; grid-template-columns: 75% 25%; }
  .ident .fields { display: grid; grid-template-columns: repeat(3, 33.3333%); align-content: start; }
  .ident .cell { min-height: 6.9mm; }
  .ident .cell b { font-size: 7pt; text-transform: uppercase; }
  .qr { padding: 1.9mm 0.5mm 0; font-size: 6pt; text-align: center; }
  .qr div {
    display: flex; align-items: center; justify-content: center;
    width: 15.2mm; height: 15.2mm; margin: 0 auto 1.5mm; border: 0.5pt dashed #666; color: #666;
  }
  .fill { flex: 1; }
  .notice { padding: 1mm; border-top: 0.5pt solid #000; text-align: center; }
  .watermark {
    position: fixed; inset: 0; z-index: 1;
    display: flex; align-items: center; justify-content: center;
    color: rgba(120, 120, 120, 0.17); font: 400 50pt/1.15 Arial, Helvetica, sans-serif; text-align: center; white-space: nowrap;
    transform: rotate(-45deg); pointer-events: none;
  }
`;

type CellOptions = { span?: 2 | 4; className?: string };

function cell(label: string, value: string | null | undefined, { span, className = "" }: CellOptions = {}) {
  const text = value?.trim() || NONE;
  const classes = ["cell", span ? `s${span}` : "", className].filter(Boolean).join(" ");

  return `<div class="${classes}"><b>${escapeHtml(label)}</b>${text === LATER ? `<span class="later">${LATER}</span>` : escapeHtml(text)}</div>`;
}

const title = (text: string) => `<div class="cell shade title">${escapeHtml(text)}</div>`;
const block = (...rows: string[]) => `<section class="block row">${rows.join("")}</section>`;
const fixedBlock = (text: string) => `<section class="block shade fixed title">${escapeHtml(text)}</section>`;

const joined = (...parts: (string | null | undefined)[]) =>
  parts.some(part => part?.trim()) ? parts.map(part => part?.trim() || NONE).join(" / ") : NONE;

/** Valor em reais; zero aparece como traço, como no portal quando o campo não vai na nota */
const money = (value: number) => (value > 0 ? formatCurrency(value) : NONE);
const sum = (...values: number[]) => values.reduce((cents, value) => cents + Math.round(value * 100), 0) / 100;

function partyCells(party: Company | Client | null, name: string | undefined, registration: string | null | undefined) {
  const address = [party?.street, party?.address_number, party?.complement, party?.neighborhood]
    .map(part => part?.trim())
    .filter(Boolean)
    .join(", ");

  return [
    cell("CNPJ / CPF / NIF", formatDocument(party?.document)),
    cell("Indicador Municipal (Inscrição)", registration),
    cell("Telefone", party?.phone),
    cell("Nome / Nome Empresarial", name, { span: 2 }),
    cell("Município / Sigla UF", joined(party?.city, party?.state)),
    cell("Código IBGE / CEP", joined(party?.city_code, formatCep(party?.zip_code ?? ""))),
    cell("Endereço", address, { span: 2 }),
    cell("E-mail", party?.email, { span: 2 })
  ].join("");
}

/** Alíquota e valor do ISS: só aparecem quando já são conhecidos antes da emissão */
function issResult(invoice: ServiceInvoice, company: Company): { rate: string; amount: string } {
  if (invoice.iss_taxation !== "tributavel") return { rate: NONE, amount: NONE };

  const insideSimples = company.tax_regime === "simples_mei"
    || (company.tax_regime === "simples" && company.simples_tax_mode === 1 && !invoice.iss_withheld);

  if (insideSimples) return { rate: NONE, amount: "Recolhido pelo Simples Nacional" };
  if (invoice.iss_rate === null) return { rate: LATER, amount: LATER };

  return { rate: formatPercent(invoice.iss_rate), amount: formatCurrency(invoice.iss_amount) };
}

function issBlock(invoice: ServiceInvoice, company: Company) {
  if (invoice.iss_taxation === "nao_incidencia") {
    return fixedBlock("TRIBUTAÇÃO MUNICIPAL (ISSQN) - OPERAÇÃO NÃO SUJEITA AO ISSQN");
  }

  const iss = issResult(invoice, company);
  const immunity = invoice.iss_taxation === "imunidade"
    ? ISS_IMMUNITY_TYPES.find(([code]) => code === invoice.iss_immunity_type)?.[1]
    : "";

  return block(
    title("TRIBUTAÇÃO MUNICIPAL (ISSQN)"),
    cell("Tipo de Tributação do ISSQN", TAXATION_TEXT[invoice.iss_taxation]),
    cell("Município / Sigla UF / País de Incidência do ISSQN", LATER, { span: 2 }),
    cell("Regime Especial de Tributação do ISSQN", REGIME_TEXT[company.special_tax_regime ?? "nenhum"]),
    cell("Tipo de Imunidade do ISSQN", immunity),
    cell("Suspensão da Exigibilidade do ISSQN", NONE),
    cell("Número Processo Suspensão", NONE),
    ...(invoice.deductions > 0 || invoice.unconditional_discount > 0
      ? [
          cell("Benefício Municipal", NONE),
          cell("Cálculo do BM", NONE),
          cell("Total de Ajustes (Deduções/Reduções)", money(invoice.deductions)),
          cell("Desconto Incondicionado", money(invoice.unconditional_discount))
        ]
      : []),
    cell("BC ISSQN", money(invoice.tax_base)),
    cell("Alíquota Aplicada", iss.rate),
    cell("Retenção do ISSQN", invoice.iss_withheld ? "Retido pelo Tomador" : "Não Retido"),
    cell("ISSQN Apurado", iss.amount)
  );
}

function federalBlock(invoice: ServiceInvoice, contributions: number) {
  const hasContributions = Boolean(invoice.pis_cofins_cst) || contributions > 0;

  return block(
    title("TRIBUTAÇÃO FEDERAL (EXCETO CBS)"),
    cell("IRRF", money(invoice.irrf_amount)),
    cell("Contribuição Previdenciária - Retida", money(invoice.inss_amount)),
    cell("Contribuições Sociais - Retidas", money(contributions)),
    // A linha do PIS e da COFINS acaba junto com eles: só vai até a competência de 2026
    ...(invoice.competence_date < "2027-01-01"
      ? [
          cell("PIS - Débito Apuração Própria", money(invoice.pis_amount)),
          cell("COFINS - Débito Apuração Própria", money(invoice.cofins_amount)),
          cell(
            "Descrição Contrib. Sociais - Retidas",
            hasContributions
              ? RETENTION_TEXT[pisCofinsRetentionCode(invoice.pis_withheld, invoice.cofins_withheld, invoice.csll_withheld)]
              : NONE,
            { span: 2 }
          )
        ]
      : [])
  );
}

function ibsCbsBlock(invoice: ServiceInvoice) {
  const informed = Boolean(invoice.ibs_cbs_cst && invoice.ibs_cbs_class_trib);
  const later = informed ? LATER : NONE;
  const operation = informed && ibsCbsTaxed(invoice.ibs_cbs_cst) ? invoice.ibs_cbs_ind_op : "";

  return block(
    title("TRIBUTAÇÃO IBS / CBS"),
    cell("CST / cClassTrib", joined(invoice.ibs_cbs_cst, invoice.ibs_cbs_class_trib)),
    cell(
      "Indicador de Operação / Código IBGE Incidência / Município Incidência / Sigla UF",
      operation ? `${operation} / município definido na emissão` : later,
      { span: 2 }
    ),
    ...[
      "Ajustes da Base de Cálculo", "Base de Cálculo Após Ajustes", "Red. Alíquota IBS / Red. Alíquota CBS", "Alíquota - IBS UF / IBS Mun",
      "Alíq. Efetiva Municipal - IBS", "Valor Apurado Municipal - IBS", "Alíq. Efetiva Estadual - IBS", "Valor Apurado Estadual - IBS",
      "Valor Total Apurado - IBS", "Alíquota - CBS", "Alíquota Efetiva - CBS", "Valor Total Apurado - CBS"
    ].map(label => cell(label, later))
  );
}

function approxTaxText(invoice: ServiceInvoice, company: Company) {
  const taxes = taxFieldsFromRow(invoice);
  const text = (federal: string, state: string, city: string) =>
    `Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012: Federais: ${federal} ; Estaduais: ${state} ; Municipais: ${city}`;

  // Incompleto ou de um tipo que a empresa não pode usar: não mostra número errado ao cliente
  if (approxTaxMissing(taxes, simplesStatus(company))) return text(NONE, NONE, NONE);

  switch (taxes.approxTaxType) {
    case "simples":
      return `Totais Aproximados dos Tributos cfe. Lei nº 12.741/2012: ${formatPercent(taxes.simplesRate)} (alíquota do Simples Nacional)`;
    case "percentual":
      return text(formatPercent(taxes.approxTaxFederal), formatPercent(taxes.approxTaxState), formatPercent(taxes.approxTaxMunicipal));
    case "valor":
      return text(
        formatCurrency(taxes.approxTaxFederalAmount),
        formatCurrency(taxes.approxTaxStateAmount),
        formatCurrency(taxes.approxTaxMunicipalAmount)
      );
    default:
      return text(NONE, NONE, NONE);
  }
}

/** Prévia da NFS-e em folha A4, para o cliente conferir antes da emissão. Não é documento fiscal. */
export function buildInvoicePreview(invoice: ServiceInvoice, company: Company, client: Client | null) {
  const status = simplesStatus(company);
  const clientName = client?.name ?? invoice.clients?.name;
  const sendsIm = company.nfse_send_im !== false;
  const withoutIss = invoice.national_tax_code.startsWith("99");

  // PIS, COFINS e CSLL retidos aparecem somados num campo só
  const contributions = sum(
    invoice.pis_withheld ? invoice.pis_amount : 0,
    invoice.cofins_withheld ? invoice.cofins_amount : 0,
    invoice.csll_withheld ? invoice.csll_amount : 0
  );
  const withheld = sum(contributions, invoice.irrf_amount, invoice.inss_amount, invoice.iss_withheld ? invoice.iss_amount : 0);
  const hasIbsCbs = Boolean(invoice.ibs_cbs_cst && invoice.ibs_cbs_class_trib);

  return `<!DOCTYPE html>
<html lang="pt-BR">
<head>
<meta charset="utf-8">
<meta name="viewport" content="width=device-width, initial-scale=1">
<title>Prévia da nota - ${escapeHtml(clientName ?? "cliente")}</title>
<style>${STYLE}</style>
</head>
<body>
<div class="watermark">PRÉVIA<br>SEM VALOR FISCAL</div>
<main class="sheet">
<header class="row shade head">
  <div class="brand"><strong>NFS-e</strong>Nota Fiscal de Serviço eletrônica</div>
  <div class="center">DANFSe v2.1 - PRÉVIA<br>Documento Auxiliar da NFS-e<br><span>PRÉVIA SEM VALOR FISCAL</span></div>
  <div class="origin">
    <p>${withoutIss ? "" : escapeHtml(`Município: ${joined(company.city, company.state)}`)}</p>
    <p>Ambiente Gerador: 2 - Sistema Nacional da NFS-e</p>
    <p>Tipo de Ambiente: ${invoice.environment === "producao" ? "1 - Produção" : "2 - Homologação"}</p>
  </div>
</header>
<section class="ident">
  <div class="fields">
    ${cell("Chave de acesso da NFS-e", LATER, { className: "s4" })}
    ${cell("Número da NFS-e", LATER)}
    ${cell("Competência da NFS-e", formatDateBR(invoice.competence_date))}
    ${cell("Data e hora da emissão da NFS-e", LATER)}
    ${cell("Número da DPS", LATER)}
    ${cell("Série da DPS", invoice.series)}
    ${cell("Data e hora da emissão da DPS", formatDateBR(invoice.issue_date))}
    ${cell("Emitente da NFS-e", "Prestador", { className: "shade" })}
    ${cell("Situação da NFS-e", "Prévia (não emitida)")}
    ${cell("Finalidade", "NFS-e regular")}
  </div>
  <div class="qr"><div>QR Code na emissão</div>O código QR e a chave de acesso, que comprovam a autenticidade da NFS-e, só existem depois da emissão</div>
</section>
${block(
    title("PRESTADOR / FORNECEDOR"),
    partyCells(company, company.name, sendsIm ? company.municipal_registration : ""),
    cell("Simples Nacional na Data de Competência", status ? SIMPLES_TEXT[status] : ""),
    cell("Regime de Apuração Tributária pelo SN", status === 3 && company.simples_tax_mode ? SIMPLES_MODE_TEXT[company.simples_tax_mode] : "", { span: 2 }),
    cell("Reg. Apur. Tributária pelo SN para IBS/CBS", NONE)
  )}
${block(title("TOMADOR / ADQUIRENTE"), partyCells(client, clientName, client?.municipal_registration))}
${fixedBlock("O DESTINATÁRIO É O PRÓPRIO TOMADOR/ADQUIRENTE DA OPERAÇÃO")}
${fixedBlock("INTERMEDIÁRIO DA OPERAÇÃO NÃO IDENTIFICADO NA NFS-e")}
<section class="block long">
  <div class="row">
    ${title("SERVIÇO PRESTADO")}
    ${cell("Código de Tributação Nacional / Municipal", joined(formatNationalCode(invoice.national_tax_code), status === 2 ? "" : invoice.municipal_tax_code))}
    ${cell("Código da NBS", formatNbs(invoice.nbs_code))}
    ${cell("Local da Prestação / Sigla UF / País", invoice.service_city ? joined(invoice.service_city, invoice.service_state, "BR") : "")}
  </div>
  <div class="fixed"><span class="label">Descrição do Serviço</span></div>
  <div class="text">${escapeHtml(invoice.description)}</div>
</section>
${issBlock(invoice, company)}
${federalBlock(invoice, contributions)}
${ibsCbsBlock(invoice)}
${status === 2 || status === 3 ? block(title("SIMPLES NACIONAL"), cell("Receita Bruta no Simples Nacional", LATER)) : ""}
${block(
    title("VALOR TOTAL DA NFS-E"),
    cell("Valor da Operação / Serviço", formatCurrency(invoice.amount)),
    cell("Desconto Incondicionado", money(invoice.unconditional_discount)),
    cell("Desconto Condicionado", NONE),
    cell("Total das Retenções (ISSQN / Federais)", money(withheld)),
    cell("Valor Líquido da NFS-e", formatCurrency(invoice.net_amount), { className: "strong" }),
    cell("Total do IBS/CBS", hasIbsCbs ? LATER : NONE),
    cell("Valor Líquido da NFS-e + IBS/CBS", hasIbsCbs ? LATER : formatCurrency(invoice.net_amount), { className: "shade strong" })
  )}
<section class="block long fill">
  <div class="row"><div class="cell shade title" style="min-height:4mm">INFORMAÇÕES COMPLEMENTARES</div></div>
  <div class="text">${escapeHtml([invoice.notes?.trim(), approxTaxText(invoice, company)].filter(Boolean).join("\n"))}</div>
</section>
<footer class="notice"><b>Esta prévia não é nota fiscal.</b> Confira os dados e avise se algo precisar ser corrigido. Os campos "${LATER}" são preenchidos pelo portal nacional.</footer>
</main>
</body>
</html>`;
}

/** Abre a janela de impressão, onde dá para escolher "Salvar como PDF". */
export function printInvoicePreview(html: string) {
  printHtml(html, "Prévia da nota de serviço", "a4");
}
