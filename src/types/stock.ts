export type StockDirection = "entrada" | "saida";

export type StockOrigin = "inicial" | "manual" | "nfe" | "venda" | "cancelamento";

export const STOCK_ORIGIN_LABELS: Record<StockOrigin, string> = {
  inicial: "Estoque inicial",
  manual: "Manual",
  nfe: "NF-e de compra",
  venda: "Venda no Caixa",
  cancelamento: "Venda cancelada"
};

export interface StockMovement {
  id: string;
  seq: number;
  product_id: string;
  movement_date: string;
  created_at: string;
  direction: StockDirection;
  origin: StockOrigin;
  document_number: string | null;
  /** Fornecedor (entrada) ou cliente (saída), como estava no dia */
  party_name: string | null;
  quantity: number;
  unit_value: number;
  total: number;
  balance_after: number;
  notes: string | null;
  products: { code: string; description: string; unit: string } | null;
}

export interface StockMovementFormData {
  productId: string;
  direction: StockDirection;
  date: string;
  quantity: number;
  unitValue: number;
  documentNumber: string;
  supplierId: string;
  clientId: string;
  notes: string;
}

/** NF-e de compra já importada */
export interface PurchaseInvoice {
  id: string;
  access_key: string;
  number: string;
  series: string | null;
  issue_date: string;
  entry_date: string;
  supplier_id: string;
  supplier_name: string;
  total: number;
  created_at: string;
  items: PurchaseInvoiceItem[];
}

export interface PurchaseInvoiceItem {
  id: string;
  position: number;
  supplier_code: string | null;
  description: string;
  unit: string | null;
  quantity: number;
  total_cost: number;
  product_id: string | null;
  stock_quantity: number | null;
  products: { code: string; description: string; unit: string } | null;
}

/** Código do produto no fornecedor, lembrado da última importação */
export interface SupplierProductCode {
  supplier_id: string;
  supplier_code: string;
  product_id: string;
  factor: number;
}
