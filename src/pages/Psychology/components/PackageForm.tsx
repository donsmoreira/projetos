import { useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { usePermissions } from "../../../hooks/useCompany";
import { sellPackage } from "../../../services/psychologyService";
import type { ChargeResult, Patient } from "../../../types/psychology";
import { todayISO } from "../../../utils/entryBatch";
import { newPaymentChoice, paymentMissing } from "../../../utils/invoicePayment";

import ChargePayment from "./ChargePayment";

type PackageFormProps = {
  patient: Patient;
  onCancel: () => void;
  onSaved: (charge: ChargeResult | null) => Promise<void> | void;
};

/** Vende um pacote de sessões: a cobrança é do valor inteiro. */
function PackageForm({ patient, onCancel, onSaved }: PackageFormProps) {
  const [sessions, setSessions] = useState(10);
  // null = valor sugerido (quantidade × valor da sessão)
  const [typedAmount, setTypedAmount] = useState<number | null>(null);
  const canReceive = usePermissions("contas_receber").canSettle;
  const [payment, setPayment] = useState(() => newPaymentChoice(canReceive));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const amount = typedAmount ?? Math.round(patient.session_price * 100) * sessions / 100;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const missing = paymentMissing({ ...payment, issueDate: todayISO() }, [], "de hoje");

    if (missing.length > 0) {
      setErrorMessage(`Forma de pagamento: informe ${missing.join(", ")}.`);
      return;
    }

    let charge: ChargeResult | null;

    try {
      setSaving(true);
      setErrorMessage("");
      charge = await sellPackage(patient.id, sessions, amount, payment);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível vender o pacote.");
      setSaving(false);
      return;
    }

    await onSaved(charge);
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="package-sessions">Quantidade de sessões</label>
          <input
            id="package-sessions"
            type="number"
            min={1}
            max={200}
            value={sessions || ""}
            onChange={event => setSessions(Number(event.target.value))}
            required
          />
        </div>

        <div className="arc-field">
          <label htmlFor="package-amount">Valor do pacote</label>
          <CurrencyInput id="package-amount" value={amount} onChange={setTypedAmount} required />
        </div>

      </div>

      <ChargePayment
        value={payment}
        amount={amount}
        onChange={value => {
          setPayment(value);
          setErrorMessage("");
        }}
        onLeave={onCancel}
      />

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
          {saving ? "Salvando..." : "Vender pacote"}
        </button>
      </div>
    </form>
  );
}

export default PackageForm;
