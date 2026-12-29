import type { Client } from "../types/client";
import type { ServiceProvider } from "../types/collaborator";
import type { Company, SpecialTaxRegime } from "../types/company";
import type { IssTaxation } from "../types/service";
import type { ServiceInvoice } from "../types/serviceInvoice";

import { ibsCbsTaxed, issRateGoesInXml, simplesStatus } from "./nfseRules";
import { pisCofinsRetentionCode, taxFieldsFromRow } from "./serviceTax";

/**
 * XML da DPS (o pedido da NFS-e), no leiaute nacional 1.02 (NT 009), em
 * produção desde 08/12/2026 e o único aceito no ambiente de teste do governo.
 * Formato conferido nos esquemas XSD de 08/12/2026 do Portal da NFS-e.
 * A ordem dos campos faz parte do formato: não trocar.
 */
const LAYOUT_VERSION = "1.02";
const APP_VERSION = "RazaoFinanceARC_0.1";

const TAXATION_CODES: Record<IssTaxation, number> = { tributavel: 1, imunidade: 2, exportacao: 3, nao_incidencia: 4 };

const SPECIAL_REGIME_CODES: Record<SpecialTaxRegime, number> = {
  nenhum: 0,
  cooperativa: 1,
  estimativa: 2,
  microempresa_municipal: 3,
  notario_registrador: 4,
  profissional_autonomo: 5,
  sociedade_profissionais: 6
};

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");
const decimal = (value: number) => Number(value || 0).toFixed(2);

/** O leiaute só aceita letras e símbolos comuns: troca aspas e traços especiais e tira o resto (ex.: emoji) */
function clean(value: string | null | undefined, max: number, keepLines = false) {
  const text = (value ?? "")
    .normalize("NFC")
    .replace(/[\u2018\u2019]/g, "'")
    .replace(/[\u201C\u201D]/g, "\"")
    .replace(/[\u2010-\u2015\u2022]/g, "-")
    .replace(/\u2026/g, "...")
    .replace(/\r\n?/g, "\n")
    .replace(/[^\n\x20-\x7E\u00A1-\u00FF]/g, " ");

  const lines = text.split("\n").map(line => line.replace(/ +/g, " ").trim());
  return lines.join(keepLines ? "\n" : " ").trim().slice(0, max).trim();
}

/** <nome>texto</nome>; vazio não entra no arquivo */
function tag(name: string, value: string | number | null | undefined) {
  if (value === null || value === undefined || value === "") return "";

  const text = String(value).replace(/&/g, "&amp;").replace(/</g, "&lt;").replace(/>/g, "&gt;");
  return `<${name}>${text}</${name}>`;
}

/** Grupo com outros campos dentro; sem nada dentro, não entra */
const group = (name: string, ...children: string[]) => {
  const content = children.join("");
  return content && `<${name}>${content}</${name}>`;
};

const document = (value: string | null | undefined) => tag(digits(value).length === 14 ? "CNPJ" : "CPF", digits(value));

function phone(value: string | null) {
  const number = digits(value);
  return tag("fone", number.length >= 6 && number.length <= 20 ? number : "");
}

/** Data e hora da emissão no horário de Brasília: agora, ou meio-dia quando a nota é de um dia anterior */
function emissionMoment(issueDate: string, now: Date) {
  const [today, time] = now.toLocaleString("sv-SE", { timeZone: "America/Sao_Paulo" }).split(" ");
  return `${issueDate}T${issueDate === today ? time : issueDate > today ? "00:00:00" : "12:00:00"}-03:00`;
}

function takerXml(client: Client) {
  return group("toma",
    document(client.document),
    tag("IM", clean(client.municipal_registration, 15)),
    tag("xNome", clean(client.name, 300)),
    group("end",
      group("endNac", tag("cMun", digits(client.city_code)), tag("CEP", digits(client.zip_code))),
      tag("xLgr", clean(client.street, 255)),
      tag("nro", clean(client.address_number, 60)),
      tag("xCpl", clean(client.complement, 156)),
      tag("xBairro", clean(client.neighborhood, 60))
    ),
    phone(client.phone),
    tag("email", clean(client.email, 80))
  );
}

function federalTaxesXml(invoice: ServiceInvoice) {
  const hasRates = invoice.pis_rate > 0 || invoice.cofins_rate > 0;
  const amount = (name: string, value: number) => tag(name, value > 0 ? decimal(value) : "");

  // Apesar do nome, vRetCSLL é a soma do PIS, da COFINS e da CSLL retidos
  const contributions = [
    invoice.pis_withheld ? invoice.pis_amount : 0,
    invoice.cofins_withheld ? invoice.cofins_amount : 0,
    invoice.csll_withheld ? invoice.csll_amount : 0
  ].reduce((cents, value) => cents + Math.round(value * 100), 0) / 100;

  return group("tribFed",
    invoice.pis_cofins_cst
      ? group("piscofins",
          tag("CST", invoice.pis_cofins_cst),
          hasRates
            ? tag("vBCPisCofins", decimal(invoice.tax_base))
              + tag("pAliqPis", decimal(invoice.pis_rate))
              + tag("pAliqCofins", decimal(invoice.cofins_rate))
              + tag("vPis", decimal(invoice.pis_amount))
              + tag("vCofins", decimal(invoice.cofins_amount))
            : "",
          hasRates || invoice.csll_withheld
            ? tag("tpRetPisCofins", pisCofinsRetentionCode(invoice.pis_withheld, invoice.cofins_withheld, invoice.csll_withheld))
            : ""
        )
      : "",
    amount("vRetCP", invoice.inss_amount),
    amount("vRetIRRF", invoice.irrf_amount),
    amount("vRetCSLL", contributions)
  );
}

function approxTaxesXml(invoice: ServiceInvoice) {
  const taxes = taxFieldsFromRow(invoice);

  return group("totTrib",
    taxes.approxTaxType === "valor"
      ? group("vTotTrib",
          tag("vTotTribFed", decimal(taxes.approxTaxFederalAmount)),
          tag("vTotTribEst", decimal(taxes.approxTaxStateAmount)),
          tag("vTotTribMun", decimal(taxes.approxTaxMunicipalAmount)))
      : taxes.approxTaxType === "percentual"
        ? group("pTotTrib",
            tag("pTotTribFed", decimal(taxes.approxTaxFederal)),
            tag("pTotTribEst", decimal(taxes.approxTaxState)),
            tag("pTotTribMun", decimal(taxes.approxTaxMunicipal)))
        : taxes.approxTaxType === "simples"
          ? tag("pTotTribSN", decimal(taxes.simplesRate))
          : tag("indTotTrib", 0)
  );
}

export type DpsData = {
  invoice: ServiceInvoice;
  company: Company;
  client: Client;
  provider: ServiceProvider;
};

/**
 * Monta o XML da DPS, ainda sem a assinatura digital.
 * Usa o próximo número do prestador sem gastar: outra nota pode ficar com ele.
 * Antes de chamar, conferir com emissionProblems() se não falta nada.
 */
export function buildDpsXml({ invoice, company, client, provider }: DpsData, now = new Date()) {
  const companyDocument = digits(company.document);
  const series = provider.nfse_series ?? "";
  const number = String(provider.nfse_next_number);
  const status = simplesStatus(company);

  const id = [
    "DPS",
    digits(company.city_code),
    companyDocument.length === 14 ? "2" : "1",
    companyDocument.padStart(14, "0"),
    series.padStart(5, "0"),
    number.padStart(15, "0")
  ].join("");

  const body = [
    tag("tpAmb", provider.nfse_environment === "producao" ? 1 : 2),
    tag("dhEmi", emissionMoment(invoice.issue_date, now)),
    tag("verAplic", APP_VERSION),
    tag("serie", series),
    tag("nDPS", number),
    tag("dCompet", invoice.competence_date),
    tag("tpEmit", 1),
    tag("finNFSe", 0),
    tag("cLocEmi", digits(company.city_code)),

    // Quem emite é o próprio prestador: nome e endereço o portal já tem, e recusa se forem enviados
    group("prest",
      document(company.document),
      tag("IM", company.nfse_send_im === false ? "" : clean(company.municipal_registration, 15)),
      phone(company.phone),
      tag("email", clean(company.email, 80)),
      group("regTrib",
        tag("opSimpNac", status ?? 1),
        tag("regApTribSN", status === 3 ? company.simples_tax_mode : ""),
        tag("regEspTrib", SPECIAL_REGIME_CODES[company.special_tax_regime ?? "nenhum"])
      )
    ),

    takerXml(client),
    tag("indDest", 0),

    group("serv",
      group("locPrest", tag("cLocPrestacao", invoice.service_city_code)),
      group("cServ",
        tag("cTribNac", digits(invoice.national_tax_code)),
        // MEI não pode informar o código municipal
        tag("cTribMun", status === 2 ? "" : digits(invoice.municipal_tax_code)),
        tag("cNBS", digits(invoice.nbs_code)),
        tag("cIntContrib", invoice.service_code.replace(/[^a-zA-Z0-9]/g, "").slice(0, 20)),
        tag("xDescServ", clean(invoice.description, 2000, true))
      ),
      group("infoCompl", tag("xInfComp", clean(invoice.notes, 2000)))
    ),

    group("valores",
      group("vServPrest", tag("vServ", decimal(invoice.amount))),
      group("vDescCondIncond", tag("vDescIncond", invoice.unconditional_discount > 0 ? decimal(invoice.unconditional_discount) : "")),
      group("vAjusteBC", tag("vAjusteBCISSQN", invoice.deductions > 0 ? decimal(invoice.deductions) : "")),
      group("trib",
        group("tribMun",
          tag("tribISSQN", TAXATION_CODES[invoice.iss_taxation]),
          tag("tpImunidade", invoice.iss_taxation === "imunidade" ? invoice.iss_immunity_type : ""),
          tag("tpRetISSQN", invoice.iss_withheld ? 2 : 1),
          tag("pAliq", invoice.iss_rate !== null && issRateGoesInXml(company, invoice.iss_taxation, invoice.iss_withheld)
            ? decimal(invoice.iss_rate) : "")
        ),
        federalTaxesXml(invoice),
        approxTaxesXml(invoice)
      )
    ),

    invoice.ibs_cbs_cst && invoice.ibs_cbs_class_trib
      ? group("IBSCBS",
          // Isenção, imunidade e não incidência: o portal recusa o indicador da operação
          tag("cIndOp", ibsCbsTaxed(invoice.ibs_cbs_cst) ? invoice.ibs_cbs_ind_op : ""),
          group("valores", group("trib",
            tag("CST", invoice.ibs_cbs_cst),
            tag("cClassTrib", invoice.ibs_cbs_class_trib)
          ))
        )
      : ""
  ].join("");

  return `<?xml version="1.0" encoding="UTF-8"?>\n<DPS xmlns="http://www.sped.fazenda.gov.br/nfse" versao="${LAYOUT_VERSION}"><infDPS Id="${id}">${body}</infDPS></DPS>`;
}

export function downloadXml(xml: string, fileName: string) {
  const url = URL.createObjectURL(new Blob([xml], { type: "application/xml" }));
  const link = window.document.createElement("a");

  link.href = url;
  link.download = fileName;
  link.click();
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

/** Baixa o XML do rascunho, para conferência. */
export function downloadDpsXml(data: DpsData) {
  downloadXml(
    buildDpsXml(data),
    `rascunho-DPS-serie-${data.provider.nfse_series}-${data.invoice.issue_date}-${data.invoice.id.slice(0, 8)}.xml`
  );
}
