import { useCallback, useEffect, useMemo, useState } from "react";

import { Ban, Pencil, Plus, RotateCcw, Search, Trash2 } from "lucide-react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import ReportButtons from "../../components/ReportButtons/ReportButtons";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany, usePermissions } from "../../hooks/useCompany";
import { deleteProduct, listProducts, setProductActive } from "../../services/productsService";
import { listSuppliers } from "../../services/suppliersService";
import type { Product } from "../../types/product";
import type { Supplier } from "../../types/supplier";
import { formatCurrency } from "../../utils/currency";
import type { ReportDocument } from "../../utils/printReport";
import { formatQuantity } from "../../utils/quantity";

import ProductFormModal from "./components/ProductFormModal";
import { formatNcm } from "./productFormData";

import "../Services/Services.css";
import "./Products.css";

type StatusFilter = "ativos" | "inativos" | "todos";
type StockFilter = "" | "baixo" | "zerado";

const STOCK_FILTER_LABELS: Record<StockFilter, string> = {
  "": "Todo o estoque",
  baixo: "No mínimo ou abaixo",
  zerado: "Zerado ou negativo"
};

function normalize(text: string) {
  return text.normalize("NFD").replace(/[\u0300-\u036f]/g, "").toLowerCase().trim();
}

const isEmpty = (product: Product) => product.track_stock && product.stock_quantity <= 0;
const isLow = (product: Product) =>
  product.track_stock && product.min_stock > 0 && product.stock_quantity <= product.min_stock;

/** Valor em centavos do que há em estoque, pelo custo médio */
const stockCents = (product: Product) =>
  product.track_stock ? Math.round(Math.max(product.stock_quantity, 0) * (product.average_cost || product.cost_price) * 100) : 0;

/** PRODUTOS → Cadastro de produtos */
function Products() {
  const permissions = usePermissions("produtos");
  const { active } = useCompany();

  const [products, setProducts] = useState<Product[]>([]);
  const [suppliers, setSuppliers] = useState<Supplier[]>([]);
  const [loading, setLoading] = useState(true);
  const [errorMessage, setErrorMessage] = useState("");
  const [search, setSearch] = useState("");
  const [statusFilter, setStatusFilter] = useState<StatusFilter>("ativos");
  const [stockFilter, setStockFilter] = useState<StockFilter>("");
  const [editing, setEditing] = useState<Product | null>(null);
  const [formOpen, setFormOpen] = useState(false);

  const load = useCallback(async () => {
    try {
      setErrorMessage("");
      const [productRows, supplierRows] = await Promise.all([
        listProducts(),
        listSuppliers().catch((): Supplier[] => [])
      ]);
      setProducts(productRows);
      setSuppliers(supplierRows);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível carregar os produtos.");
    } finally {
      setLoading(false);
    }
  }, []);

  useEffect(() => {
    const timer = window.setTimeout(() => void load(), 0);
    return () => window.clearTimeout(timer);
  }, [load]);

  // Os filtros só valem depois de clicar em Buscar
  const searchFilters = useAppliedFilters({ search, statusFilter, stockFilter });
  const applied = searchFilters.applied;

  const visible = useMemo(() => {
    const term = normalize(applied.search);

    return products.filter(product => {
      if (applied.statusFilter === "ativos" && !product.active) return false;
      if (applied.statusFilter === "inativos" && product.active) return false;
      if (applied.stockFilter === "baixo" && !isLow(product)) return false;
      if (applied.stockFilter === "zerado" && !isEmpty(product)) return false;

      return !term || normalize(
        `${product.code} ${product.barcode ?? ""} ${product.description} ${product.category ?? ""} ${product.brand ?? ""} ${product.ncm ?? ""}`
      ).includes(term);
    });
  }, [products, applied]);

  const stockValue = visible.reduce((sum, product) => sum + stockCents(product), 0) / 100;

  function openForm(product: Product | null) {
    setEditing(product);
    setFormOpen(true);
  }

  async function handleToggle(product: Product) {
    const confirmed = await appConfirm(
      product.active
        ? `Inativar o produto "${product.description}"? Ele some da busca do Caixa.`
        : `Reativar o produto "${product.description}"?`
    );

    if (!confirmed) return;

    try {
      await setProductActive(product.id, !product.active);
      await load();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível alterar o produto.");
    }
  }

  async function handleDelete(product: Product) {
    if (!(await appConfirm(`Tem certeza que deseja excluir o produto "${product.description}"?`))) {
      return;
    }

    try {
      await deleteProduct(product.id);
      await load();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível excluir o produto.");
    }
  }

  function getReport(): ReportDocument | null {
    const company = active?.company;

    return company ? {
      company,
      title: "Relatório de produtos",
      filters: [
        ["Situação", { ativos: "Ativos", inativos: "Inativos", todos: "Todos" }[applied.statusFilter]],
        ["Estoque", STOCK_FILTER_LABELS[applied.stockFilter]],
        ...(applied.search.trim() ? [["Busca", applied.search.trim()] as [string, string]] : [])
      ],
      summary: [["Produtos", String(visible.length)], ["Valor em estoque", formatCurrency(stockValue)]],
      columns: [
        { label: "Código" },
        { label: "Descrição", isLong: true },
        { label: "NCM" },
        { label: "Estoque", isNumber: true },
        { label: "Custo", isNumber: true },
        { label: "Venda", isNumber: true },
        { label: "Em estoque", isNumber: true }
      ],
      rows: visible.map(product => [
        product.code,
        product.description,
        formatNcm(product.ncm ?? "") || "—",
        product.track_stock ? `${formatQuantity(product.stock_quantity)} ${product.unit}` : "—",
        formatCurrency(product.cost_price),
        formatCurrency(product.sale_price),
        product.track_stock ? formatCurrency(stockCents(product) / 100) : "—"
      ]),
      footer: ["Total", "", "", "", "", "", formatCurrency(stockValue)]
    } : null;
  }

  return (
    <div className="svc-page">
      <section className="svc-header">
        <div>
          <h2>Cadastro de produtos</h2>
          <p>Produtos que a empresa vende, com valores, tributação e estoque.</p>
        </div>

        <div className="svc-header-actions">
          <ReportButtons getReport={getReport} disabled={visible.length === 0} />
          {permissions.canCreate && (
            <button type="button" className="svc-primary-button" onClick={() => openForm(null)}>
              <Plus size={17} /> Cadastrar produto
            </button>
          )}
        </div>
      </section>

      <section className="svc-content">
        <form
          className="svc-filters"
          onSubmit={event => {
            event.preventDefault();
            searchFilters.apply();
          }}
        >
          <label className="svc-search">
            <Search size={16} />
            <input
              type="search"
              placeholder="Pesquisar por código, código de barras, descrição, categoria, marca ou NCM..."
              value={search}
              onChange={event => setSearch(event.target.value)}
            />
          </label>

          <select
            className="svc-select"
            value={statusFilter}
            onChange={event => setStatusFilter(event.target.value as StatusFilter)}
            aria-label="Situação"
          >
            <option value="ativos">Ativos</option>
            <option value="inativos">Inativos</option>
            <option value="todos">Todos</option>
          </select>

          <select
            className="svc-select"
            value={stockFilter}
            onChange={event => setStockFilter(event.target.value as StockFilter)}
            aria-label="Estoque"
          >
            {(Object.keys(STOCK_FILTER_LABELS) as StockFilter[]).map(key => (
              <option key={key} value={key}>{STOCK_FILTER_LABELS[key]}</option>
            ))}
          </select>

          <FilterSearchButton pending={searchFilters.pending} />
        </form>

        {loading && <div className="svc-state">Carregando produtos...</div>}
        {!loading && errorMessage && <div className="svc-state svc-state-error">{errorMessage}</div>}

        {!loading && !errorMessage && visible.length === 0 && (
          <div className="svc-state">
            {products.length === 0
              ? "Nenhum produto cadastrado. Clique em \"Cadastrar produto\" ou importe uma NF-e de compra."
              : "Nenhum produto encontrado com esses filtros."}
          </div>
        )}

        {!loading && !errorMessage && visible.length > 0 && (
          <>
            <div className="svc-table-wrapper">
              <table className="svc-table">
                <thead>
                  <tr>
                    <th>Código</th>
                    <th>Descrição</th>
                    <th className="svc-number">Estoque</th>
                    <th className="svc-number">Custo</th>
                    <th className="svc-number">Venda</th>
                    <th className="svc-actions-col">Ações</th>
                  </tr>
                </thead>
                <tbody>
                  {visible.map(product => (
                    <tr key={product.id} className={product.active ? "" : "is-inactive"}>
                      <td>
                        <strong>{product.code}</strong>
                        {product.barcode && <small>{product.barcode}</small>}
                      </td>
                      <td className="svc-description">
                        {product.description}
                        {!product.active && <span className="svc-badge-muted">Inativo</span>}
                        {(product.category || product.brand) && (
                          <small>{[product.category, product.brand].filter(Boolean).join(" · ")}</small>
                        )}
                      </td>
                      <td className="svc-number">
                        {product.track_stock ? (
                          <span className={isEmpty(product) ? "is-negative" : isLow(product) ? "is-low" : ""}>
                            {formatQuantity(product.stock_quantity)} {product.unit}
                          </span>
                        ) : "—"}
                        {isLow(product) && <small>mínimo {formatQuantity(product.min_stock)}</small>}
                      </td>
                      <td className="svc-number">{formatCurrency(product.cost_price)}</td>
                      <td className="svc-number">{product.sale_price > 0 ? formatCurrency(product.sale_price) : "Sem preço"}</td>
                      <td className="svc-actions-col">
                        <div className="svc-actions">
                          {permissions.canUpdate && (
                            <>
                              <button
                                type="button"
                                className="svc-icon-button"
                                title="Editar produto"
                                aria-label={`Editar ${product.description}`}
                                onClick={() => openForm(product)}
                              >
                                <Pencil size={16} />
                              </button>
                              <button
                                type="button"
                                className="svc-icon-button"
                                title={product.active ? "Inativar produto" : "Reativar produto"}
                                aria-label={`${product.active ? "Inativar" : "Reativar"} ${product.description}`}
                                onClick={() => void handleToggle(product)}
                              >
                                {product.active ? <Ban size={16} /> : <RotateCcw size={16} />}
                              </button>
                            </>
                          )}

                          {permissions.canDelete && (
                            <button
                              type="button"
                              className="svc-icon-button svc-icon-danger"
                              title="Excluir produto"
                              aria-label={`Excluir ${product.description}`}
                              onClick={() => void handleDelete(product)}
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </div>
                      </td>
                    </tr>
                  ))}
                </tbody>
              </table>
            </div>

            <div className="svc-totals-line">
              {visible.length} {visible.length === 1 ? "produto" : "produtos"} · {formatCurrency(stockValue)} em estoque
            </div>
          </>
        )}
      </section>

      {formOpen && (
        <ProductFormModal
          product={editing}
          products={products}
          suppliers={suppliers}
          onClose={() => setFormOpen(false)}
          onSaved={async () => {
            setFormOpen(false);
            await load();
          }}
        />
      )}
    </div>
  );
}

export default Products;
