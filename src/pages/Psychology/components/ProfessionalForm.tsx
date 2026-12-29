import { useState } from "react";
import type { FormEvent } from "react";

import { useAuth } from "../../../contexts/AuthContext";
import { saveProfessional } from "../../../services/psychologyService";
import type { Professional } from "../../../types/psychology";
import { formatCpf, isValidCpf } from "../../../utils/document";

type ProfessionalFormProps = {
  /** Quem este usuário pode alterar: ele mesmo, ou todos se for administrador */
  professionals: Professional[];
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Nome, CRP e CPF do psicólogo que saem na assinatura do recibo. */
function ProfessionalForm({ professionals, onCancel, onSaved }: ProfessionalFormProps) {
  const { user } = useAuth();
  const [selected, setSelected] = useState(
    () => professionals.find(item => item.user_id === user?.id) ?? professionals[0]
  );
  const [name, setName] = useState(selected.name);
  const [crp, setCrp] = useState(selected.crp ?? "");
  const [document, setDocument] = useState(formatCpf(selected.document));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  function choose(userId: string) {
    const next = professionals.find(item => item.user_id === userId);
    if (!next) return;

    setSelected(next);
    setName(next.name);
    setCrp(next.crp ?? "");
    setDocument(formatCpf(next.document));
    setErrorMessage("");
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (document && !isValidCpf(document)) {
      setErrorMessage("CPF inválido.");
      return;
    }

    try {
      setSaving(true);
      setErrorMessage("");
      await saveProfessional(selected.user_id, name, crp, document.replace(/\D/g, ""));
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar.");
      setSaving(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-form-grid">
        {professionals.length > 1 && (
          <div className="arc-field arc-field-full">
            <label htmlFor="professional-user">Psicólogo</label>
            <select id="professional-user" value={selected.user_id} onChange={event => choose(event.target.value)}>
              {professionals.map(item => <option key={item.user_id} value={item.user_id}>{item.name}</option>)}
            </select>
          </div>
        )}

        <div className="arc-field arc-field-full">
          <label htmlFor="professional-name">Nome no recibo</label>
          <input id="professional-name" type="text" maxLength={120} value={name} onChange={event => setName(event.target.value)} required />
        </div>

        <div className="arc-field">
          <label htmlFor="professional-crp">CRP</label>
          <input
            id="professional-crp"
            type="text"
            maxLength={20}
            placeholder="07/12345"
            value={crp}
            onChange={event => setCrp(event.target.value)}
          />
        </div>

        <div className="arc-field">
          <label htmlFor="professional-document">CPF <small>· opcional</small></label>
          <input
            id="professional-document"
            type="text"
            inputMode="numeric"
            value={document}
            onChange={event => setDocument(formatCpf(event.target.value))}
          />
        </div>
      </div>

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
          {saving ? "Salvando..." : "Salvar"}
        </button>
      </div>
    </form>
  );
}

export default ProfessionalForm;
