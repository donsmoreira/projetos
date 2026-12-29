import { useState } from "react";
import type { FormEvent } from "react";

import Modal from "../../../components/Modal/Modal";
import { useGuardedClose } from "../useGuardedClose";

export type ClinicalValues = Record<string, string>;

export type ClinicalField = {
  key: string;
  label: string;
  type: "text" | "area" | "date" | "select";
  options?: [string, string][];
  required?: boolean;
  /** Data mais nova aceita (AAAA-MM-DD) */
  max?: string;
  rows?: number;
  hint?: string;
};

type ClinicalFormProps = {
  title: string;
  fields: ClinicalField[];
  initial: ClinicalValues;
  onSave: (values: ClinicalValues) => Promise<void>;
  onClose: () => void;
};

/** Janela dos registros sigilosos (avaliação, objetivo, tarefa e humor). */
function ClinicalForm({ title, fields, initial, onSave, onClose }: ClinicalFormProps) {
  const [values, setValues] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");
  const { setDirty, guardedClose } = useGuardedClose(onClose);

  function update(key: string, value: string) {
    setValues(current => ({ ...current, [key]: value }));
    setErrorMessage("");
    setDirty(true);
  }

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    const missing = fields.find(field => field.required && !values[field.key]?.trim());

    if (missing) {
      setErrorMessage(`Preencha "${missing.label}".`);
      return;
    }

    try {
      setSaving(true);
      await onSave(values);
      onClose();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar.");
      setSaving(false);
    }
  }

  return (
    <Modal title={title} subtitle="Só você, psicólogo responsável, lê este registro." onClose={guardedClose} width={720}>
      <form className="arc-form" onSubmit={handleSubmit} noValidate>
        <div className="arc-form-grid">
          {fields.map(field => {
            const id = `clinical-${field.key}`;
            const value = values[field.key] ?? "";

            return (
              <div key={field.key} className={`arc-field ${field.type === "area" || field.type === "text" ? "arc-field-full" : ""}`}>
                <label htmlFor={id}>{field.label}</label>
                {field.type === "area" && (
                  <textarea id={id} rows={field.rows ?? 3} value={value} onChange={event => update(field.key, event.target.value)} />
                )}
                {field.type === "select" && (
                  <select id={id} value={value} onChange={event => update(field.key, event.target.value)}>
                    {field.options?.map(([key, label]) => <option key={key} value={key}>{label}</option>)}
                  </select>
                )}
                {(field.type === "text" || field.type === "date") && (
                  <input
                    id={id}
                    type={field.type}
                    max={field.max}
                    value={value}
                    onChange={event => update(field.key, event.target.value)}
                  />
                )}
                {field.hint && <small className="arc-hint">{field.hint}</small>}
              </div>
            );
          })}
        </div>

        {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

        <div className="arc-form-actions">
          <button type="button" className="arc-button arc-button-secondary" onClick={guardedClose} disabled={saving}>
            Cancelar
          </button>
          <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
            {saving ? "Salvando..." : "Salvar"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default ClinicalForm;
