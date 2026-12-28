import { useState } from "react";
import type { FormEvent } from "react";

import { cancelCashSale } from "../../../services/cashSalesService";
import type { CashSale } from "../../../types/cashSale";
import { formatCurrency } from "../../../utils/currency";

type CancelSaleFormProps = {
  sale: CashSale;
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

function CancelSaleForm({ sale, onCancel, onSaved }: CancelSaleFormProps) {
  const [reason, setReason] = useState("");
  const [submitting, setSubmitting] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!reason.trim()) {
      setErrorMessage("Informe o motivo do cancelamento.");
      return;
    }

    try {
      setSubmitting(true);
      setErrorMessage("");
      await cancelCashSale(sale.id, reason.trim());
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível cancelar a venda.");
      setSubmitting(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <p className="arc-hint">
        A venda de {formatCurrency(sale.total)} fica registrada como cancelada.{" "}
        {sale.payment_method === "dinheiro" && "O valor sai do saldo do caixa: devolva o dinheiro ao cliente."}
        {sale.payment_method === "pix" && "A entrada some da conta bancária no sistema. A devolução do Pix é feita por você no app do banco."}
        {(sale.payment_method === "debito" || sale.payment_method === "credito") &&
          "As contas a receber dela são apagadas. O estorno no cartão é feito por você na maquininha."}
        {sale.payment_method === "crediario" && "As parcelas dela em Contas a Receber são apagadas."}
      </p>

      <div className="arc-field">
        <label htmlFor="cancel-sale-reason">Motivo</label>
        <input
          id="cancel-sale-reason"
          type="text"
          value={reason}
          onChange={event => {
            setReason(event.target.value);
            setErrorMessage("");
          }}
          placeholder="Ex.: Cliente desistiu"
          maxLength={300}
          autoFocus
        />
      </div>

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={submitting}>
          Voltar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={submitting}>
          {submitting ? "Cancelando..." : "Cancelar venda"}
        </button>
      </div>
    </form>
  );
}

export default CancelSaleForm;
