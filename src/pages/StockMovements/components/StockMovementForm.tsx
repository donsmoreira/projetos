import { useRef, useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import QuantityInput from "../../../components/QuantityInput/QuantityInput";
import SearchSelect from "../../../components/SearchSelect/SearchSelect";
import { createStockMovement } from "../../../services/stockService";
import type { Client } from "../../../types/client";
import type { Product } from "../../../types/product";
import type { StockDirection, StockMovementFormData } from "../../../types/stock";
import type { Supplier } from "../../../types/supplier";
import { formatCurrency } from "../../../utils/currency";
import { todayISO } from "../../../utils/entryBatch";
import { formatQuantity, lineCents } from "../../../utils/quantity";

type StockMovementFormProps = {
  products: Product[];
  suppliers: Supplier[];
  clients: Client[];
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Movimentação manual: entrada (compra, ajuste) ou saída (venda por fora, perda, uso próprio). */
function StockMovementForm({ products, suppliers, clients, onCancel, onSaved }: StockMovementFormProps) {
  const [form, setForm] = useState<StockMovementFormData>(() => ({
    productId: "",
    direction: "entrada",
    date: todayISO(),
    quantity: 0,
    unitValue: 0,
    documentNumber: "",
    supplierId: "",
    clientId: "",
    notes: ""
  }));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const sending = useRef(false);

  const isEntry = form.direction === "entrada";
  const product = products.find(option => option.id === form.productId);
  const balance = product ? product.stock_quantity + (isEntry ? form.quantity : -form.quantity) : 0;

  const productOptions = products
    .filter(option => option.active && option.track_stock)
    .map(option => ({ value: option.id, label: `${option.code} - ${option.description}` }));

  const partyOptions = [
    { value: "", label: "Não informar" },
    ...(isEntry ? suppliers : clients)
      .filter(party => party.active !== false)
      .map(party => ({ value: party.id, label: party.name }))
  ];

  function update(changes: Partial<StockMovementFormData>) {
    setErrorMessage("");
    setForm(current => ({ ...current, ...changes }));
  }

  /** Trocou o produto ou o tipo: sugere o custo (entrada) ou o preço de venda (saída) */
  function choose(productId: string, direction: StockDirection) {
    const next = products.find(option => option.id === productId);
    const value = next ? (direction === "entrada" ? next.cost_price : next.sale_price) : 0;

    update({ productId, direction, unitValue: Math.round(value * 100) / 100 });
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (sending.current) return;
    if (!form.productId) return setErrorMessage("Escolha o produto.");
    if (form.quantity <= 0) return setErrorMessage("Informe a quantidade.");
    if (!form.date || form.date > todayISO()) return setErrorMessage("A data não pode ser futura.");

    try {
      sending.current = true;
      setSaving(true);
      await createStockMovement(form);
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível gravar a movimentação.");
    } finally {
      sending.current = false;
      setSaving(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-field">
        <label>Produto</label>
        <SearchSelect
          label="Produto"
          value={form.productId}
          options={productOptions}
          onChange={productId => choose(productId, form.direction)}
          placeholder="Escolha o produto"
          searchPlaceholder="Digite o código ou o nome..."
          emptyText="Nenhum produto com controle de estoque."
        />
      </div>

      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="stock-direction">Tipo</label>
          <select
            id="stock-direction"
            value={form.direction}
            onChange={event => choose(form.productId, event.target.value as StockDirection)}
          >
            <option value="entrada">Entrada</option>
            <option value="saida">Saída</option>
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="stock-date">Data</label>
          <input id="stock-date" type="date" max={todayISO()} value={form.date} onChange={event => update({ date: event.target.value })} />
        </div>

        <div className="arc-field">
          <label htmlFor="stock-quantity">Quantidade{product ? ` (${product.unit})` : ""}</label>
          <QuantityInput id="stock-quantity" value={form.quantity} onChange={quantity => update({ quantity })} />
        </div>

        <div className="arc-field">
          <label htmlFor="stock-value">{isEntry ? "Valor de compra por unidade (R$)" : "Valor de venda por unidade (R$)"}</label>
          <CurrencyInput id="stock-value" value={form.unitValue} onChange={unitValue => update({ unitValue })} />
        </div>

        <div className="arc-field">
          <label htmlFor="stock-document">Número do documento</label>
          <input
            id="stock-document"
            autoComplete="off"
            maxLength={60}
            value={form.documentNumber}
            onChange={event => update({ documentNumber: event.target.value })}
          />
        </div>

        <div className="arc-field">
          <label>{isEntry ? "Fornecedor" : "Cliente"}</label>
          <SearchSelect
            key={form.direction}
            label={isEntry ? "Fornecedor" : "Cliente"}
            value={isEntry ? form.supplierId : form.clientId}
            options={partyOptions}
            onChange={id => update(isEntry ? { supplierId: id } : { clientId: id })}
            placeholder="Não informar"
          />
        </div>

        <div className="arc-field arc-field-full">
          <label htmlFor="stock-notes">Observação</label>
          <input
            id="stock-notes"
            autoComplete="off"
            maxLength={300}
            value={form.notes}
            onChange={event => update({ notes: event.target.value })}
            placeholder={isEntry ? "Ex.: acerto de contagem" : "Ex.: produto vencido"}
          />
        </div>
      </div>

      {product && form.quantity > 0 && (
        <div className="prod-facts">
          <div>
            <span>Total</span>
            <strong>{formatCurrency(lineCents(Math.round(form.unitValue * 100), form.quantity) / 100)}</strong>
          </div>
          <div>
            <span>Estoque depois</span>
            <strong className={balance < 0 ? "is-negative" : ""}>{formatQuantity(balance)} {product.unit}</strong>
          </div>
        </div>
      )}

      <small className="arc-hint">A movimentação manual muda só o estoque. Ela não lança nada no financeiro.</small>

      {errorMessage && <div className="arc-form-error" role="alert">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={saving}>Cancelar</button>
        <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
          {saving ? "Gravando..." : "Gravar movimentação"}
        </button>
      </div>
    </form>
  );
}

export default StockMovementForm;
