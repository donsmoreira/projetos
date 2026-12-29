import { useState } from "react";
import type { FormEvent } from "react";

import { chargeSessions } from "../../../services/psychologyService";
import type { TherapySession } from "../../../types/psychology";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";

type ChargeSessionsFormProps = {
  patientId: string;
  /** Sessões ainda não cobradas deste paciente */
  sessions: TherapySession[];
  onCancel: () => void;
  onSaved: (receivableId: string) => Promise<void> | void;
};

/** Junta as sessões escolhidas em uma conta a receber só (fechamento do mês). */
function ChargeSessionsForm({ patientId, sessions, onCancel, onSaved }: ChargeSessionsFormProps) {
  const [selected, setSelected] = useState(() => sessions.map(item => item.id));
  const [dueDate, setDueDate] = useState(todayISO());
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const total = sessions
    .filter(item => selected.includes(item.id))
    .reduce((sum, item) => sum + Math.round(item.amount * 100), 0) / 100;

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    let receivableId: string;

    try {
      setSaving(true);
      setErrorMessage("");
      receivableId = await chargeSessions(patientId, selected, dueDate);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível criar a cobrança.");
      setSaving(false);
      return;
    }

    await onSaved(receivableId);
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

      <div className="arc-form-grid">
        <div className="arc-field">
          <label htmlFor="charge-due">Vencimento</label>
          <input id="charge-due" type="date" value={dueDate} onChange={event => setDueDate(event.target.value)} required />
        </div>

        <div className="arc-field">
          <span className="arc-field-label">Total ({selected.length} {selected.length === 1 ? "sessão" : "sessões"})</span>
          <strong>{formatCurrency(total)}</strong>
        </div>
      </div>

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
