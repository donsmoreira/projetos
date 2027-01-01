import { useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import ManagementAccountSelect from "../../../components/ManagementAccountSelect/ManagementAccountSelect";
import Modal from "../../../components/Modal/Modal";
import QuantityInput from "../../../components/QuantityInput/QuantityInput";
import RateInput from "../../../components/RateInput/RateInput";
import SearchSelect from "../../../components/SearchSelect/SearchSelect";
import { useCompany } from "../../../hooks/useCompany";
import { createProduct, updateProduct } from "../../../services/productsService";
import { PRODUCT_UNITS } from "../../../types/product";
import type { Product, ProductFormData } from "../../../types/product";
import type { Supplier } from "../../../types/supplier";
import { formatCurrency } from "../../../utils/currency";
import { formatQuantity } from "../../../utils/quantity";
import { formFromProduct, isValidBarcode, marginFrom, nextProductCode, productProblem } from "../productFormData";
import type { ProductTab } from "../productFormData";

import ProductFiscalTab from "./ProductFiscalTab";

type ProductFormModalProps = {
  product: Product | null;
  /** Para sugerir código, categorias e marcas já usadas */
  products: Product[];
  suppliers: Supplier[];
  onClose: () => void;
  onSaved: () => Promise<void> | void;
};

const TABS: [ProductTab, string][] = [
  ["informacoes", "Informações"],
  ["valores", "Valores"],
  ["fiscal", "Fiscal"],
  ["estoque", "Estoque"]
];

function usedValues(products: Product[], key: "category" | "brand") {
  return [...new Set(products.map(product => product[key]).filter((value): value is string => Boolean(value)))]
    .sort((a, b) => a.localeCompare(b, "pt-BR"));
}

/** Cadastro do produto em abas: Informações, Valores, Fiscal e Estoque. */
function ProductFormModal({ product, products, suppliers, onClose, onSaved }: ProductFormModalProps) {
  const { active } = useCompany();

  const [tab, setTab] = useState<ProductTab>("informacoes");
  const [form, setForm] = useState<ProductFormData>(() => formFromProduct(product, nextProductCode(products)));
  const [margin, setMargin] = useState(() => marginFrom(product?.cost_price ?? 0, product?.sale_price ?? 0));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const barcode = form.barcode.replace(/\D/g, "");
  const profit = Math.round((form.salePrice - form.costPrice) * 100) / 100;
  const unitKnown = PRODUCT_UNITS.some(([code]) => code === form.unit);

  const supplierOptions = [
    { value: "", label: "Nenhum" },
    ...suppliers
      .filter(supplier => supplier.active !== false || supplier.id === form.supplierId)
      .map(supplier => ({ value: supplier.id, label: supplier.name }))
  ];

  function update(changes: Partial<ProductFormData>) {
    setErrorMessage("");
    setForm(current => ({ ...current, ...changes }));
  }

  function changePrices(changes: { costPrice?: number; salePrice?: number }) {
    const next = { ...form, ...changes };
    update(changes);
    setMargin(marginFrom(next.costPrice, next.salePrice));
  }

  function changeMargin(value: number) {
    setMargin(value);

    if (form.costPrice > 0) {
      update({ salePrice: Math.round(form.costPrice * (1 + value / 100) * 100) / 100 });
    }
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const problem = productProblem(form);

    if (problem) {
      setTab(problem[0]);
      setErrorMessage(problem[1]);
      return;
    }

    try {
      setSaving(true);
      setErrorMessage("");
      await (product ? updateProduct(product.id, form) : createProduct(form));
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar o produto.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <Modal
      title={product ? "Editar produto" : "Cadastrar produto"}
      subtitle={form.description.trim() || "Dados do produto"}
      onClose={onClose}
      width={860}
    >
      <form className="arc-form" onSubmit={handleSubmit} noValidate>
        <div className="prod-tabs" role="tablist" aria-label="Partes do cadastro">
          {TABS.map(([key, label]) => (
            <button
              key={key}
              type="button"
              role="tab"
              aria-selected={tab === key}
              className={tab === key ? "is-active" : ""}
              onClick={() => setTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {tab === "informacoes" && (
          <div className="arc-form-grid svc-grid-3">
            <div className="arc-field">
              <label htmlFor="prod-code">Código <span className="svc-required">obrigatório</span></label>
              <input id="prod-code" autoComplete="off" maxLength={30} value={form.code} onChange={event => update({ code: event.target.value })} />
            </div>

            <div className="arc-field svc-span-2">
              <label htmlFor="prod-description">Descrição <span className="svc-required">obrigatório</span></label>
              <input
                id="prod-description"
                autoComplete="off"
                maxLength={200}
                value={form.description}
                onChange={event => update({ description: event.target.value })}
              />
            </div>

            <div className="arc-field">
              <label htmlFor="prod-barcode">Código de barras (GTIN)</label>
              <input
                id="prod-barcode"
                inputMode="numeric"
                autoComplete="off"
                value={form.barcode}
                onChange={event => update({ barcode: event.target.value.replace(/\D/g, "").slice(0, 14) })}
                onKeyDown={event => {
                  // O leitor de código de barras manda Enter no fim: não salva o cadastro
                  if (event.key === "Enter") event.preventDefault();
                }}
              />
              {barcode.length >= 8 && !isValidBarcode(barcode) && (
                <small className="svc-warning">O número não confere com o padrão GTIN. Veja se digitou certo.</small>
              )}
            </div>

            <div className="arc-field">
              <label htmlFor="prod-unit">Unidade de medida</label>
              <select id="prod-unit" value={form.unit} onChange={event => update({ unit: event.target.value })}>
                {!unitKnown && <option value={form.unit}>{form.unit}</option>}
                {PRODUCT_UNITS.map(([code, label]) => <option key={code} value={code}>{code} - {label}</option>)}
              </select>
            </div>

            <div className="arc-field">
              <label htmlFor="prod-brand">Marca</label>
              <input
                id="prod-brand"
                list="prod-brand-list"
                autoComplete="off"
                maxLength={80}
                value={form.brand}
                onChange={event => update({ brand: event.target.value })}
              />
              <datalist id="prod-brand-list">
                {usedValues(products, "brand").map(value => <option key={value} value={value} />)}
              </datalist>
            </div>

            <div className="arc-field">
              <label htmlFor="prod-category">Categoria</label>
              <input
                id="prod-category"
                list="prod-category-list"
                autoComplete="off"
                maxLength={80}
                value={form.category}
                onChange={event => update({ category: event.target.value })}
              />
              <datalist id="prod-category-list">
                {usedValues(products, "category").map(value => <option key={value} value={value} />)}
              </datalist>
            </div>

            <div className="arc-field svc-span-2">
              <label>Fornecedor principal</label>
              <SearchSelect
                label="Fornecedor principal"
                value={form.supplierId}
                options={supplierOptions}
                onChange={supplierId => update({ supplierId })}
                placeholder="Nenhum"
                searchPlaceholder="Digite o nome do fornecedor..."
              />
            </div>

            <div className="arc-field arc-field-full">
              <label htmlFor="prod-notes">Observações</label>
              <textarea id="prod-notes" rows={2} value={form.notes} onChange={event => update({ notes: event.target.value })} />
            </div>
          </div>
        )}

        {tab === "valores" && (
          <>
            <div className="arc-form-grid svc-grid-3">
              <div className="arc-field">
                <label htmlFor="prod-cost">Preço de custo (R$)</label>
                <CurrencyInput id="prod-cost" value={form.costPrice} onChange={costPrice => changePrices({ costPrice })} />
              </div>

              <div className="arc-field">
                <label htmlFor="prod-margin">Margem sobre o custo (%)</label>
                <RateInput
                  id="prod-margin"
                  value={Math.max(margin, 0)}
                  max={99999}
                  disabled={form.costPrice <= 0}
                  onChange={value => changeMargin(value ?? 0)}
                />
                {form.costPrice <= 0 && <small className="arc-hint">Informe o custo para usar a margem.</small>}
              </div>

              <div className="arc-field">
                <label htmlFor="prod-price">Preço de venda (R$)</label>
                <CurrencyInput id="prod-price" value={form.salePrice} onChange={salePrice => changePrices({ salePrice })} />
              </div>
            </div>

            <div className="prod-facts">
              <div>
                <span>Lucro por unidade</span>
                <strong className={profit < 0 ? "is-negative" : ""}>{form.salePrice > 0 ? formatCurrency(profit) : "—"}</strong>
              </div>
              <div>
                <span>Custo médio do estoque</span>
                <strong>{product && product.average_cost > 0 ? formatCurrency(product.average_cost) : "—"}</strong>
              </div>
            </div>

            {form.salePrice > 0 && profit < 0 && <small className="svc-warning">O preço de venda está abaixo do custo.</small>}

            <div className="arc-field">
              <label htmlFor="prod-account">Conta gerencial da venda</label>
              <ManagementAccountSelect
                id="prod-account"
                type="receita"
                value={form.managementAccountId}
                onChange={(managementAccountId, managementCategory) => update({ managementAccountId, managementCategory })}
              />
            </div>
          </>
        )}

        {tab === "fiscal" && <ProductFiscalTab form={form} company={active?.company} onChange={update} />}

        {tab === "estoque" && (
          <>
            <label className="svc-check">
              <input type="checkbox" checked={form.trackStock} onChange={event => update({ trackStock: event.target.checked })} />
              Controlar o estoque deste produto
            </label>

            {form.trackStock ? (
              <>
                {product ? (
                  <div className="prod-facts">
                    <div>
                      <span>Quantidade atual</span>
                      <strong className={product.stock_quantity < 0 ? "is-negative" : ""}>
                        {formatQuantity(product.stock_quantity)} {product.unit}
                      </strong>
                    </div>
                    <div>
                      <span>Valor em estoque (custo)</span>
                      <strong>{formatCurrency(Math.max(product.stock_quantity, 0) * (product.average_cost || product.cost_price))}</strong>
                    </div>
                  </div>
                ) : null}

                <div className="arc-form-grid svc-grid-3">
                  {!product && (
                    <div className="arc-field">
                      <label htmlFor="prod-initial">Estoque inicial</label>
                      <QuantityInput id="prod-initial" value={form.initialStock} onChange={initialStock => update({ initialStock })} />
                    </div>
                  )}

                  <div className="arc-field">
                    <label htmlFor="prod-min">Estoque mínimo</label>
                    <QuantityInput id="prod-min" value={form.minStock} onChange={minStock => update({ minStock })} />
                  </div>

                  <div className="arc-field">
                    <label htmlFor="prod-max">Estoque máximo</label>
                    <QuantityInput id="prod-max" value={form.maxStock} onChange={maxStock => update({ maxStock })} />
                  </div>

                  <div className="arc-field">
                    <label htmlFor="prod-location">Localização</label>
                    <input
                      id="prod-location"
                      autoComplete="off"
                      maxLength={60}
                      value={form.location}
                      onChange={event => update({ location: event.target.value })}
                      placeholder="Ex.: Prateleira A3"
                    />
                  </div>
                </div>

                {product && (
                  <small className="arc-hint">Para corrigir a quantidade, use Produtos → Movimentação de estoque → Nova movimentação.</small>
                )}
              </>
            ) : (
              <small className="arc-hint">Sem controle, o produto é vendido sem conferir nem baixar quantidade.</small>
            )}
          </>
        )}

        {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

        <div className="arc-form-actions">
          <button type="button" className="arc-button arc-button-secondary" onClick={onClose} disabled={saving}>Cancelar</button>
          <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
            {saving ? "Salvando..." : product ? "Salvar alterações" : "Cadastrar produto"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default ProductFormModal;
