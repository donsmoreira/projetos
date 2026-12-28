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
  const methods = new Set(sale.payments.map(payment => payment.method));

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
        {methods.has("dinheiro") && "O valor em dinheiro sai do saldo do caixa: devolva ao cliente. "}
        {methods.has("pix") && "A entrada do Pix some da conta bancária no sistema. A devolução é feita por você no app do banco. "}
        {(methods.has("debito") || methods.has("credito")) &&
          "As contas a receber do cartão são apagadas. O estorno é feito por você na maquininha. "}
        {methods.has("crediario") && "As parcelas do crediário em Contas a Receber são apagadas."}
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
