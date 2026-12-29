import { useCallback, useState } from "react";
import type { FormEvent } from "react";

import Modal from "../../../components/Modal/Modal";
import { getSessionNote, saveSessionNote } from "../../../services/psychologyService";
import type { TherapySession } from "../../../types/psychology";
import { formatDateBR } from "../../../utils/entryBatch";
import { useGuardedClose } from "../useGuardedClose";
import { useLoad } from "../useLoad";

type SessionNoteProps = {
  session: TherapySession;
  onClose: () => void;
};

/** Anotação sigilosa da sessão: abre só para o psicólogo responsável. */
function SessionNote({ session, onClose }: SessionNoteProps) {
  const { data, loading, error } = useLoad(useCallback(() => getSessionNote(session.id), [session.id]));
  // null = ainda não mexeu no texto
  const [draft, setDraft] = useState<string | null>(null);
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  const { setDirty, guardedClose } = useGuardedClose(onClose);

  const text = draft ?? data ?? "";

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!text.trim()) {
      setErrorMessage("Escreva a anotação.");
      return;
    }

    try {
      setSaving(true);
      await saveSessionNote(session, text);
      onClose();
    } catch (reason) {
      setErrorMessage(reason instanceof Error ? reason.message : "Não foi possível salvar a anotação.");
      setSaving(false);
    }
  }

  return (
    <Modal
      title={`Anotação da sessão de ${formatDateBR(session.session_date)}`}
      subtitle="Só você, psicólogo responsável, lê esta anotação."
      onClose={guardedClose}
      width={720}
    >
      <form className="arc-form" onSubmit={handleSubmit}>
        <div className="arc-field">
          <label htmlFor="note-text">Anotação</label>
          <textarea
            id="note-text"
            rows={12}
            value={text}
            disabled={loading || Boolean(error)}
            placeholder={loading ? "Carregando..." : ""}
            onChange={event => {
              setDraft(event.target.value);
              setDirty(event.target.value !== (data ?? ""));
              setErrorMessage("");
            }}
          />
        </div>

        {(errorMessage || error) && <div className="arc-form-error">{errorMessage || error}</div>}

        <div className="arc-form-actions">
          <button type="button" className="arc-button arc-button-secondary" onClick={guardedClose} disabled={saving}>
            Fechar
          </button>
          <button type="submit" className="arc-button arc-button-primary" disabled={saving || draft === null || draft === data}>
            {saving ? "Salvando..." : "Salvar anotação"}
          </button>
        </div>
      </form>
    </Modal>
  );
}

export default SessionNote;
