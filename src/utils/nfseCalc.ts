import type { AddressFields } from "../types/address";
import type { Client } from "../types/client";
import type { Company } from "../types/company";
import type { ServiceInvoice, ServiceInvoiceFormData } from "../types/serviceInvoice";
import { approxTaxMissing, cityAgreementMatters, hasSpecialRegime, issRateNeeded, simplesStatus, withholdingBlock } from "./nfseRules";
import { taxFieldsFromRow } from "./serviceTax";

const onlyDigits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");

/** Cidade onde o serviço foi feito, no formato do formulário da nota */
export type ServiceLocation = Pick<ServiceInvoiceFormData, "serviceCity" | "serviceState" | "serviceCityCode">;

export function locationFrom(place: Partial<AddressFields> | null): ServiceLocation {
  return {
    serviceCity: place?.city ?? "",
    serviceState: place?.state ?? "",
    serviceCityCode: place?.city_code ?? ""
  };
}

/** O que falta na NOTA para emitir (fora os dados da empresa, do cliente e do pagamento). */
export function invoiceMissing(invoice: ServiceInvoice, company: Company | null | undefined): string[] {
  const missing: string[] = [];

  if (!invoice.provider_id) missing.push("prestador de serviço");
  if (!invoice.service_city_code) missing.push("cidade onde o serviço foi feito");
  if (invoice.iss_taxation === "imunidade" && !invoice.iss_immunity_type) missing.push("tipo de imunidade do ISS");
  if (invoice.iss_withheld && withholdingBlock(company, invoice.iss_taxation)) {
    missing.push('retenção do ISS como "Não retido"');
  }
  if (invoice.iss_rate === null && issRateNeeded(company, invoice.iss_taxation, invoice.iss_withheld)) {
    missing.push("alíquota do ISS");
  }
  if (invoice.iss_taxation !== "tributavel" && hasSpecialRegime(company)) {
    missing.push('regime especial "Nenhum" na empresa (os outros só valem para operação tributável)');
  }

  if (cityAgreementMatters(company, invoice.iss_taxation) && company?.nfse_city_agreement == null) {
    missing.push("se a prefeitura é conveniada (responder no cadastro da empresa)");
  }
  if (invoice.iss_taxation === "exportacao") {
    missing.push("dados do exterior (a exportação de serviço ainda não está pronta no sistema)");
  }
  if (!invoice.pis_cofins_cst && (invoice.pis_rate > 0 || invoice.cofins_rate > 0 || invoice.csll_withheld)) {
    missing.push("CST do PIS/COFINS");
  }

  const approx = approxTaxMissing(taxFieldsFromRow(invoice), simplesStatus(company));
  if (approx) missing.push(approx);

  return missing;
}

/** O que falta no cadastro da EMPRESA (prestador) para emitir a NFS-e. */
export function providerMissing(company: Company | null | undefined): string[] {
  if (!company) return ["Abra uma empresa."];

  const missing: string[] = [];
  const doc = onlyDigits(company.document);

  if (doc.length !== 11 && doc.length !== 14) missing.push("CPF ou CNPJ da empresa");
  if (!company.nfse_enabled) missing.push('marcar "Emissão de NFS-e"');
  if (!company.tax_regime && doc.length === 14) missing.push("enquadramento (regime tributário)");
  if (company.tax_regime === "simples" && !company.simples_tax_mode) missing.push("apuração do Simples (ME/EPP)");
  if (hasSpecialRegime(company) && (company.tax_regime === "simples_mei" || (company.tax_regime === "simples" && company.simples_tax_mode === 1))) {
    missing.push('regime especial "Nenhum" (MEI e quem paga o ISS pelo Simples não usam outro)');
  }
  if (onlyDigits(company.zip_code).length !== 8) missing.push("CEP");
  if (!company.street?.trim()) missing.push("rua do endereço");
  if (!company.address_number?.trim()) missing.push("número do endereço");
  if (onlyDigits(company.city_code).length !== 7) missing.push("código IBGE da cidade");

  return missing;
}

/** Tudo o que falta para gerar o XML ou emitir (fora o certificado e o pagamento) */
export function emissionProblems(
  invoice: ServiceInvoice,
  company: Company | null | undefined,
  client: Client | null | undefined
): string[] {
  return [
    ...invoiceMissing(invoice, company).map(item => `Nota: ${item}`),
    ...providerMissing(company).map(item => `Empresa: ${item}`),
    ...takerMissing(client)
      .filter(item => !item.startsWith("e-mail"))
      .map(item => `Cliente: ${item}`)
  ];
}

/** O que falta no cadastro do CLIENTE (tomador). */
export function takerMissing(client: Client | null | undefined): string[] {
  if (!client) return ["escolha o cliente (tomador)"];

  const missing: string[] = [];
  const doc = onlyDigits(client.document);

  if (doc.length !== 11 && doc.length !== 14) missing.push("CPF ou CNPJ do cliente");
  if (onlyDigits(client.zip_code).length !== 8) missing.push("CEP do cliente");
  if (!client.street?.trim()) missing.push("rua do cliente");
  if (!client.address_number?.trim()) missing.push("número do endereço do cliente");
  if (!client.neighborhood?.trim()) missing.push("bairro do cliente");
  if (onlyDigits(client.city_code).length !== 7) missing.push("código IBGE da cidade do cliente");
  if (!client.email?.trim()) missing.push("e-mail do cliente (para enviar a nota)");

  return missing;
}

/** Arredonda como o banco de dados (round half away from zero, 2 casas). */
function round2(value: number) {
  const cents = Math.round(Math.abs(value) * 100 + 1e-9);
  return (Math.sign(value) * cents) / 100;
}

export type InvoiceTotals = {
  taxBase: number;
  iss: number;
  pis: number;
  cofins: number;
  csll: number;
  irrf: number;
  inss: number;
  /** retenções federais (só o que é descontado do líquido) */
  federal: number;
  withheld: number;
  net: number;
  /** Mensagem quando os valores não fecham */
  problem: string;
};

/**
 * Mesma conta do banco (função service_invoice_compute), só para mostrar na
 * tela enquanto a nota é montada. O valor gravado é sempre o do banco.
 */
export function computeInvoiceTotals(form: ServiceInvoiceFormData): InvoiceTotals {
  const amount = round2(Number(form.amount || 0));
  const discount = round2(Number(form.unconditionalDiscount || 0));
  const deductions = round2(Number(form.deductions || 0));
  const base = round2(amount - discount - deductions);

  const pct = (rate: number | null) => round2((base * Number(rate || 0)) / 100);

  const iss = form.issTaxation === "tributavel" ? pct(form.issRate) : 0;
  const pis = pct(form.pisRate);
  const cofins = pct(form.cofinsRate);
  const csll = pct(form.csllRate);
  const irrf = pct(form.irrfRate);
  const inss = pct(form.inssRate);
  // Retenções federais: PIS, COFINS e CSLL só quando marcados como retidos; IRRF e INSS sempre
  const federal = round2(
    (form.pisWithheld ? pis : 0) + (form.cofinsWithheld ? cofins : 0) + (form.csllWithheld ? csll : 0) + irrf + inss
  );
  const withheld = round2((form.issWithheld ? iss : 0) + federal);
  const net = round2(amount - discount - withheld);

  let problem = "";

  if (amount <= 0) {
    problem = "Informe o valor do serviço.";
  } else if (base <= 0) {
    problem = "O valor do serviço precisa ser maior que o desconto e as deduções.";
  } else if (net < 0) {
    problem = "As retenções são maiores que o valor da nota.";
  }

  return { taxBase: base, iss, pis, cofins, csll, irrf, inss, federal, withheld, net, problem };
}
