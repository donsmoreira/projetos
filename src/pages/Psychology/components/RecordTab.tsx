import { useEffect, useState } from "react";
import type { FormEvent } from "react";

import { saveRecord } from "../../../services/psychologyService";
import type { PatientRecord } from "../../../types/psychology";

type RecordTabProps = {
  patientId: string;
  initial: PatientRecord;
};

const FIELDS: { key: keyof PatientRecord; label: string; rows: number }[] = [
  { key: "complaint", label: "Motivo da procura / queixa principal", rows: 3 },
  { key: "history", label: "Histórico (pessoal, familiar e de saúde)", rows: 5 },
  { key: "medications", label: "Medicação e outros acompanhamentos", rows: 2 },
  { key: "hypothesis", label: "Avaliação e hipóteses", rows: 3 },
  { key: "goals", label: "Objetivos do acompanhamento", rows: 3 },
  { key: "notes", label: "Outras observações", rows: 3 }
];

/** Prontuário: só aparece (e só vem do banco) para o psicólogo responsável. */
function RecordTab({ patientId, initial }: RecordTabProps) {
  const [saved, setSaved] = useState(initial);
  const [record, setRecord] = useState(initial);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const dirty = JSON.stringify(saved) !== JSON.stringify(record);

  // Fechar ou atualizar a página com texto não salvo: o navegador pergunta antes
  useEffect(() => {
    if (!dirty) return;

    const warn = (event: BeforeUnloadEvent) => event.preventDefault();

    window.addEventListener("beforeunload", warn);
    return () => window.removeEventListener("beforeunload", warn);
  }, [dirty]);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    try {
      setSaving(true);
      setErrorMessage("");
      await saveRecord(patientId, record);
      setSaved(record);
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar o prontuário.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <small className="arc-hint">
        Só você, psicólogo responsável, lê esta página. O administrador e a secretária não têm acesso pelo sistema.
      </small>

      {FIELDS.map(field => (
        <div className="arc-field" key={field.key}>
          <label htmlFor={`record-${field.key}`}>{field.label}</label>
          <textarea
            id={`record-${field.key}`}
            rows={field.rows}
            value={record[field.key]}
            onChange={event => setRecord(current => ({ ...current, [field.key]: event.target.value }))}
          />
        </div>
      ))}

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        {dirty && <small className="arc-hint">Há alterações não salvas.</small>}
        <button type="submit" className="arc-button arc-button-primary" disabled={saving || !dirty}>
          {saving ? "Salvando..." : dirty ? "Salvar prontuário" : "Prontuário salvo"}
        </button>
      </div>
    </form>
  );
}

export default RecordTab;
