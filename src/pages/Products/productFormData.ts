import type { Product, ProductFormData } from "../../types/product";

/** 12345678 → 1234.56.78 */
export function formatNcm(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 8);
  return [digits.slice(0, 4), digits.slice(4, 6), digits.slice(6, 8)].filter(Boolean).join(".");
}

/** 1234567 → 12.345.67 */
export function formatCest(value: string) {
  const digits = value.replace(/\D/g, "").slice(0, 7);
  return [digits.slice(0, 2), digits.slice(2, 5), digits.slice(5, 7)].filter(Boolean).join(".");
}

/** Próximo código livre, seguindo os códigos só com números (até 6 dígitos) */
export function nextProductCode(products: { code: string }[]) {
  const last = products.reduce((max, { code }) => /^\d{1,6}$/.test(code) ? Math.max(max, Number(code)) : max, 0);
  return String(last + 1).padStart(3, "0");
}

/** Margem em % sobre o custo; sem custo, zero */
export function marginFrom(cost: number, price: number) {
  return cost > 0 ? Math.round((price / cost - 1) * 10000) / 100 : 0;
}

/** Dígito verificador do código de barras (GTIN-8, 12, 13 e 14) */
export function isValidBarcode(code: string) {
  if (!/^(\d{8}|\d{12,14})$/.test(code)) {
    return false;
  }

  const digits = [...code].map(Number);
  const check = digits.pop();
  const sum = digits.reverse().reduce((total, digit, index) => total + digit * (index % 2 === 0 ? 3 : 1), 0);

  return (10 - (sum % 10)) % 10 === check;
}

export function formFromProduct(product: Product | null, code: string): ProductFormData {
  return {
    code: product?.code ?? code,
    barcode: product?.barcode ?? "",
    description: product?.description ?? "",
    unit: product?.unit ?? "UN",
    category: product?.category ?? "",
    brand: product?.brand ?? "",
    supplierId: product?.supplier_id ?? "",
    notes: product?.notes ?? "",

    costPrice: product?.cost_price ?? 0,
    salePrice: product?.sale_price ?? 0,
    managementAccountId: product?.management_account_id ?? "",
    managementCategory: product?.management_category ?? "",

    ncm: formatNcm(product?.ncm ?? ""),
    cest: formatCest(product?.cest ?? ""),
    origin: product?.origin ?? 0,
    benefitCode: product?.benefit_code ?? "",
    cfopInState: product?.cfop_in_state ?? "",
    cfopOutState: product?.cfop_out_state ?? "",
    icmsCst: product?.icms_cst ?? "",
    icmsRate: product?.icms_rate ?? 0,
    icmsBaseReduction: product?.icms_base_reduction ?? 0,
    icmsStMva: product?.icms_st_mva ?? 0,
    icmsStRate: product?.icms_st_rate ?? 0,
    fcpRate: product?.fcp_rate ?? 0,
    ipiCst: product?.ipi_cst ?? "",
    ipiRate: product?.ipi_rate ?? 0,
    pisCst: product?.pis_cst ?? "",
    pisRate: product?.pis_rate ?? 0,
    cofinsCst: product?.cofins_cst ?? "",
    cofinsRate: product?.cofins_rate ?? 0,

    ibsCbsCst: product?.ibs_cbs_cst ?? "",
    ibsCbsClassTrib: product?.ibs_cbs_class_trib ?? "",
    isCst: product?.is_cst ?? "",
    isClassTrib: product?.is_class_trib ?? "",
    isRate: product?.is_rate ?? 0,

    trackStock: product?.track_stock ?? true,
    initialStock: 0,
    minStock: product?.min_stock ?? 0,
    maxStock: product?.max_stock ?? 0,
    location: product?.location ?? ""
  };
}

export type ProductTab = "informacoes" | "valores" | "fiscal" | "estoque";

/** Primeiro problema do cadastro e a aba onde ele está */
export function productProblem(form: ProductFormData): [ProductTab, string] | null {
  const barcode = form.barcode.replace(/\D/g, "");
  const size = (text: string) => text.replace(/\D/g, "").length;

  if (!form.code.trim()) return ["informacoes", "Informe o código do produto."];
  if (!form.description.trim()) return ["informacoes", "Informe a descrição do produto."];
  if (barcode && (barcode.length < 8 || barcode.length > 14)) {
    return ["informacoes", "O código de barras precisa ter de 8 a 14 números."];
  }

  if (size(form.ncm) % 8 !== 0) return ["fiscal", "O NCM precisa ter 8 números."];
  if (size(form.cest) % 7 !== 0) return ["fiscal", "O CEST precisa ter 7 números."];
  if (form.benefitCode.trim() && ![8, 10].includes(form.benefitCode.trim().length)) {
    return ["fiscal", "O código de benefício fiscal (cBenef) tem 8 ou 10 letras e números."];
  }
  if (form.cfopInState && !/^5\d{3}$/.test(form.cfopInState)) {
    return ["fiscal", "O CFOP dentro do estado tem 4 números e começa com 5."];
  }
  if (form.cfopOutState && !/^6\d{3}$/.test(form.cfopOutState)) {
    return ["fiscal", "O CFOP fora do estado tem 4 números e começa com 6."];
  }
  if (form.isCst && form.isCst.length !== 3) return ["fiscal", "O CST do Imposto Seletivo tem 3 números."];
  if (form.isClassTrib && form.isClassTrib.length !== 6) {
    return ["fiscal", "A classificação do Imposto Seletivo tem 6 números."];
  }

  const rates = [form.icmsRate, form.icmsBaseReduction, form.icmsStRate, form.fcpRate, form.ipiRate, form.pisRate, form.cofinsRate, form.isRate];
  if (rates.some(rate => rate < 0 || rate > 100)) return ["fiscal", "As alíquotas vão de 0% a 100%."];

  if (form.maxStock > 0 && form.maxStock < form.minStock) {
    return ["estoque", "O estoque máximo não pode ser menor que o mínimo."];
  }

  return null;
}
