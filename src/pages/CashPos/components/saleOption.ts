import type { Product } from "../../../types/product";
import type { Service } from "../../../types/service";

/** O que dá para vender no Caixa: produto ou serviço */
export type SaleOption = {
  kind: "produto" | "servico";
  id: string;
  code: string;
  barcode: string;
  description: string;
  price: number;
  /** Quantidade em estoque; null = não controla (serviços, por exemplo) */
  stock: number | null;
  unit: string;
};

/** Produtos e serviços ativos, em ordem alfabética */
export function buildSaleOptions(products: Product[], services: Service[]): SaleOption[] {
  return [
    ...products.filter(product => product.active).map((product): SaleOption => ({
      kind: "produto",
      id: product.id,
      code: product.code,
      barcode: product.barcode ?? "",
      description: product.description,
      price: product.sale_price,
      stock: product.track_stock ? product.stock_quantity : null,
      unit: product.unit
    })),
    ...services.filter(service => service.active).map((service): SaleOption => ({
      kind: "servico",
      id: service.id,
      code: service.code,
      barcode: "",
      description: service.description,
      price: service.unit_price,
      stock: null,
      unit: service.unit
    }))
  ].sort((a, b) => a.description.localeCompare(b.description, "pt-BR"));
}
