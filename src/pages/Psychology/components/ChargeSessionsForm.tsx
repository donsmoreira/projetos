import { useState } from "react";
import type { FormEvent } from "react";

import { usePermissions } from "../../../hooks/useCompany";
import { chargeSessions } from "../../../services/psychologyService";
import type { ChargeResult, TherapySession } from "../../../types/psychology";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { newPaymentChoice, paymentMissing } from "../../../utils/invoicePayment";

import ChargePayment from "./ChargePayment";

type ChargeSessionsFormProps = {
  patientId: string;
  /** Sessões ainda não cobradas deste paciente */
  sessions: TherapySession[];
  onCancel: () => void;
  onSaved: (charge: ChargeResult) => Promise<void> | void;
};

/** Junta as sessões escolhidas em uma cobrança só (fechamento do mês). */
function ChargeSessionsForm({ patientId, sessions, onCancel, onSaved }: ChargeSessionsFormProps) {
  const [selected, setSelected] = useState(() => sessions.map(item => item.id));
  const canReceive = usePermissions("contas_receber").canSettle;
  const [payment, setPayment] = useState(() => newPaymentChoice(canReceive));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const total = sessions
    .filter(item => selected.includes(item.id))
    .reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const missing = paymentMissing({ ...payment, issueDate: todayISO() }, [], "de hoje");

    if (missing.length > 0) {
      setErrorMessage(`Forma de pagamento: informe ${missing.join(", ")}.`);
      return;
    }

    let charge: ChargeResult;

    try {
      setSaving(true);
      setErrorMessage("");
      charge = await chargeSessions(patientId, selected, payment);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível criar a cobrança.");
      setSaving(false);
      return;
    }

    await onSaved(charge);
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="psych-check-list">
        {sessions.map(item => (
          <label className="psych-check" key={item.id}>
            <input
              type="checkbox"
              checked={selected.includes(item.id)}
              onChange={event => setSelected(current => event.target.checked
                ? [...current, item.id]
                : current.filter(id => id !== item.id))}
            />
            <span>{formatDateBR(item.session_date)}{item.attendance === "falta" ? " (falta)" : ""}</span>
            <span>{formatCurrency(item.amount)}</span>
          </label>
        ))}
      </div>

      <div className="arc-field">
        <span className="arc-field-label">Total ({selected.length} {selected.length === 1 ? "sessão" : "sessões"})</span>
        <strong>{formatCurrency(total)}</strong>
      </div>

      <ChargePayment
        value={payment}
        amount={total}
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
        <button type="submit" className="arc-button arc-button-primary" disabled={saving || selected.length === 0}>
          {saving ? "Criando..." : "Criar cobrança"}
        </button>
      </div>
    </form>
  );
}

export default ChargeSessionsForm;
