import { useEffect, useRef, useState } from "react";

import { Pencil, Undo2 } from "lucide-react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { formatCurrency } from "../../../utils/currency";
import { toCents } from "../../../utils/salePayment";

type CartPriceProps = {
  serviceId: string;
  serviceName: string;
  /** Preço do cadastro */
  listPrice: number;
  /** Preço digitado nesta venda; null = o do cadastro */
  price: number | null;
  canEdit: boolean;
  onChange: (price: number | null) => void;
};

/** Preço do item na venda: clique para digitar outro (o cadastro não muda). */
function CartPrice({ serviceId, serviceName, listPrice, price, canEdit, onChange }: CartPriceProps) {
  const [draft, setDraft] = useState<number | null>(null);
  const field = useRef<HTMLSpanElement>(null);
  const editing = draft !== null;

  useEffect(() => {
    if (editing) {
      field.current?.querySelector("input")?.select();
    }
  }, [editing]);

  // Vazio ou zero não vale: continua o preço que estava
  function confirm() {
    if (draft !== null && draft > 0) {
      onChange(toCents(draft) === toCents(listPrice) ? null : draft);
    }

    setDraft(null);
  }

  if (draft !== null) {
    return (
      <span
        ref={field}
        className="pos-price-edit"
        onBlur={confirm}
        onKeyDown={event => {
          if (event.key === "Enter") {
            event.preventDefault();
            confirm();
          } else if (event.key === "Escape") {
            event.stopPropagation();
            setDraft(null);
          }
        }}
      >
        <label htmlFor={`pos-price-${serviceId}`}>Preço (R$)</label>
        <CurrencyInput id={`pos-price-${serviceId}`} value={draft} onChange={setDraft} />
      </span>
    );
  }

  const text = `${formatCurrency(price ?? listPrice)} cada`;

  return (
    <span className="pos-price">
      {canEdit ? (
        <button
          type="button"
          onClick={() => setDraft(price ?? listPrice)}
          aria-label={`Alterar o preço de ${serviceName}`}
          title="Alterar o preço só nesta venda"
        >
          {text} <Pencil size={11} />
        </button>
      ) : text}
      {price !== null && (
        <>
          <s>{formatCurrency(listPrice)}</s>
          <button
            type="button"
            onClick={() => onChange(null)}
            aria-label={`Voltar ao preço do cadastro de ${serviceName}`}
            title="Voltar ao preço do cadastro"
          >
            <Undo2 size={12} />
          </button>
        </>
      )}
    </span>
  );
}

export default CartPrice;
