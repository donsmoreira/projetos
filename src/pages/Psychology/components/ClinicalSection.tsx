import type { ReactNode } from "react";

import { Pencil, Trash2 } from "lucide-react";

type ClinicalSectionProps = {
  title: string;
  addLabel: string;
  onAdd: () => void;
  /** Mostrado no lugar da lista quando não há nada */
  empty: { title: string; text: string } | null;
  children: ReactNode;
};

/** Título, botão de adicionar e a lista (ou o aviso de lista vazia). */
function ClinicalSection({ title, addLabel, onAdd, empty, children }: ClinicalSectionProps) {
  return (
    <>
      <div className="psych-section-head">
        <h3>{title}</h3>
        <button type="button" className="arc-button arc-button-primary" onClick={onAdd}>{addLabel}</button>
      </div>

      {empty ? (
        <div className="suppliers-empty">
          <h3>{empty.title}</h3>
          <p>{empty.text}</p>
        </div>
      ) : children}
    </>
  );
}

type RowActionsProps = {
  /** Para leitores de tela: "a avaliação PHQ-9" */
  name: string;
  busy: boolean;
  onEdit: () => void;
  onDelete: () => void;
  children?: ReactNode;
};

export function RowActions({ name, busy, onEdit, onDelete, children }: RowActionsProps) {
  return (
    <div className="psych-row-actions">
      {children}
      <button type="button" className="suppliers-action-button" title="Editar" aria-label={`Editar ${name}`} disabled={busy} onClick={onEdit}>
        <Pencil size={16} />
      </button>
      <button
        type="button"
        className="suppliers-action-button suppliers-action-danger"
        title="Excluir"
        aria-label={`Excluir ${name}`}
        disabled={busy}
        onClick={onDelete}
      >
        <Trash2 size={16} />
      </button>
    </div>
  );
}

export default ClinicalSection;
