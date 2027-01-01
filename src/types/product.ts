/** Produto do cadastro (o saldo e o custo médio são calculados no banco) */
export interface Product {
  id: string;
  company_id: string;

  code: string;
  /** Código de barras (GTIN/EAN) */
  barcode: string | null;
  description: string;
  unit: string;
  category: string | null;
  brand: string | null;
  supplier_id: string | null;
  active: boolean;
  notes: string | null;

  cost_price: number;
  average_cost: number;
  sale_price: number;
  management_account_id: string | null;
  management_category: string | null;

  ncm: string | null;
  cest: string | null;
  origin: number;
  benefit_code: string | null;
  cfop_in_state: string | null;
  cfop_out_state: string | null;
  /** CST (Regime Normal) ou CSOSN (Simples) */
  icms_cst: string | null;
  icms_rate: number;
  icms_base_reduction: number;
  icms_st_mva: number;
  icms_st_rate: number;
  fcp_rate: number;
  ipi_cst: string | null;
  ipi_rate: number;
  pis_cst: string | null;
  pis_rate: number;
  cofins_cst: string | null;
  cofins_rate: number;

  /** Reforma tributária */
  ibs_cbs_cst: string | null;
  ibs_cbs_class_trib: string | null;
  is_cst: string | null;
  is_class_trib: string | null;
  is_rate: number;

  track_stock: boolean;
  stock_quantity: number;
  min_stock: number;
  max_stock: number;
  location: string | null;
}

export interface ProductFormData {
  code: string;
  barcode: string;
  description: string;
  unit: string;
  category: string;
  brand: string;
  supplierId: string;
  notes: string;

  costPrice: number;
  salePrice: number;
  managementAccountId: string;
  managementCategory: string;

  ncm: string;
  cest: string;
  origin: number;
  benefitCode: string;
  cfopInState: string;
  cfopOutState: string;
  icmsCst: string;
  icmsRate: number;
  icmsBaseReduction: number;
  icmsStMva: number;
  icmsStRate: number;
  fcpRate: number;
  ipiCst: string;
  ipiRate: number;
  pisCst: string;
  pisRate: number;
  cofinsCst: string;
  cofinsRate: number;

  ibsCbsCst: string;
  ibsCbsClassTrib: string;
  isCst: string;
  isClassTrib: string;
  isRate: number;

  trackStock: boolean;
  /** Só no cadastro novo: vira a primeira movimentação */
  initialStock: number;
  minStock: number;
  maxStock: number;
  location: string;
}

export const PRODUCT_UNITS: [string, string][] = [
  ["UN", "Unidade"],
  ["PC", "Peça"],
  ["CX", "Caixa"],
  ["PCT", "Pacote"],
  ["FD", "Fardo"],
  ["KIT", "Kit"],
  ["CJ", "Conjunto"],
  ["PAR", "Par"],
  ["DZ", "Dúzia"],
  ["KG", "Quilograma"],
  ["G", "Grama"],
  ["TON", "Tonelada"],
  ["L", "Litro"],
  ["ML", "Mililitro"],
  ["M", "Metro"],
  ["CM", "Centímetro"],
  ["M2", "Metro quadrado"],
  ["M3", "Metro cúbico"],
  ["RL", "Rolo"],
  ["SC", "Saco"],
  ["GL", "Galão"],
  ["LT", "Lata"],
  ["BD", "Balde"],
  ["FR", "Frasco"],
  ["MIL", "Milheiro"]
];
