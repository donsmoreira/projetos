import type { Company } from "../types/company";
import type { ApproxTaxType, IssTaxation, ServiceTaxFields } from "../types/service";
import { APPROX_TAX_TYPE_LABELS } from "../types/service";

/** Situação perante o Simples Nacional (opSimpNac da NFS-e nacional) */
export type SimplesStatus = 1 | 2 | 3;

export const SIMPLES_STATUS_LABELS: Record<SimplesStatus, string> = {
  1: "Não optante",
  2: "Optante - MEI",
  3: "Optante - ME/EPP"
};

/** CST do IBS/CBS em que há imposto a calcular (400 = isenção; 410 = imunidade e não incidência) */
export const ibsCbsTaxed = (cst: string | null) => cst !== "400" && cst !== "410";

/** Vem do enquadramento da empresa. null = CNPJ sem enquadramento (não dá para saber). */
export function simplesStatus(company: Pick<Company, "tax_regime" | "document"> | null | undefined): SimplesStatus | null {
  if (company?.tax_regime === "simples") return 3;
  if (company?.tax_regime === "simples_mei") return 2;
  if (company?.tax_regime) return 1;

  return (company?.document ?? "").replace(/\D/g, "").length === 11 ? 1 : null;
}

/** Tipos de tributos aproximados que o portal aceita para cada situação */
export function approxTaxTypes(status: SimplesStatus | null): ApproxTaxType[] {
  if (status === 3) return ["simples", "percentual", "valor"];
  if (status === 2) return ["nao_informar", "percentual", "valor"];
  return ["percentual", "valor"];
}

export function defaultApproxTaxType(status: SimplesStatus | null): ApproxTaxType {
  return approxTaxTypes(status)[0];
}

type ApproxTaxes = Pick<
  ServiceTaxFields,
  | "approxTaxType" | "simplesRate"
  | "approxTaxFederal" | "approxTaxState" | "approxTaxMunicipal"
  | "approxTaxFederalAmount" | "approxTaxStateAmount" | "approxTaxMunicipalAmount"
>;

/** O que falta nos tributos aproximados para emitir ("" = nada) */
export function approxTaxMissing(taxes: ApproxTaxes, status: SimplesStatus | null): string {
  const type = taxes.approxTaxType;

  if (!type) return "tipo de tributos aproximados";

  if (!approxTaxTypes(status).includes(type)) {
    return `outro tipo de tributos aproximados ("${APPROX_TAX_TYPE_LABELS[type]}" não vale para esta empresa)`;
  }

  if (type === "simples" && !(taxes.simplesRate > 0)) return "percentual aproximado do Simples Nacional";

  if (type === "percentual" && !(taxes.approxTaxFederal + taxes.approxTaxState + taxes.approxTaxMunicipal > 0)) {
    return "percentuais dos tributos aproximados";
  }

  if (type === "valor" && !(taxes.approxTaxFederalAmount + taxes.approxTaxStateAmount + taxes.approxTaxMunicipalAmount > 0)) {
    return "valores dos tributos aproximados";
  }

  return "";
}

/** Por que o ISS não pode ser retido ("" = pode) */
export function withholdingBlock(company: Company | null | undefined, taxation: IssTaxation): string {
  if (taxation !== "tributavel") return "Só há retenção quando o ISS é operação tributável.";
  if (company?.tax_regime === "simples_mei") return "MEI não tem ISS retido.";
  if (hasSpecialRegime(company)) return "Empresa com regime especial de tributação não tem ISS retido.";
  return "";
}

export function hasSpecialRegime(company: Company | null | undefined): boolean {
  return Boolean(company?.special_tax_regime) && company?.special_tax_regime !== "nenhum";
}

/** ISS pago dentro do Simples: MEI, ou ME/EPP que apura tudo pelo Simples */
function issInsideSimples(company: Company | null | undefined): boolean {
  return company?.tax_regime === "simples_mei" || (company?.tax_regime === "simples" && company.simples_tax_mode === 1);
}

/**
 * A alíquota do ISS vai no XML? Com a prefeitura conveniada o portal usa a dela
 * e recusa a nossa; na ME/EPP com tudo pelo Simples, só vai quando há retenção.
 */
export function issRateGoesInXml(company: Company | null | undefined, taxation: IssTaxation, withheld: boolean): boolean {
  if (taxation !== "tributavel" || hasSpecialRegime(company) || company?.tax_regime === "simples_mei") return false;
  return issInsideSimples(company) ? withheld : company?.nfse_city_agreement === false;
}

/** Saber se a prefeitura é conveniada muda o XML desta nota */
export function cityAgreementMatters(company: Company | null | undefined, taxation: IssTaxation): boolean {
  return taxation === "tributavel" && !hasSpecialRegime(company) && !issInsideSimples(company);
}

/** A nota precisa da alíquota do ISS (em branco não serve) */
export function issRateNeeded(company: Company | null | undefined, taxation: IssTaxation, withheld: boolean): boolean {
  if (withholdingBlock(company, taxation)) return false;
  if (withheld) return true;

  // Sem convênio, o portal não tem a alíquota da prefeitura
  return company?.nfse_city_agreement === false && !issInsideSimples(company);
}
