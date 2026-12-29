import { useState } from "react";
import { Link } from "react-router-dom";

import { NotebookPen, Trash2 } from "lucide-react";

import { appAlert, appConfirm } from "../../../components/Dialog/dialog";
import { useAuth } from "../../../contexts/AuthContext";
import { usePermissions } from "../../../hooks/useCompany";
import { deleteSession } from "../../../services/psychologyService";
import type { Patient, TherapySession } from "../../../types/psychology";
import { formatCurrency } from "../../../utils/currency";
import { formatDateBR } from "../../../utils/entryBatch";

import SessionNote from "./SessionNote";

type SessionsTableProps = {
  sessions: TherapySession[];
  patients: Patient[];
  /** Na página do paciente o nome não se repete */
  showPatient?: boolean;
  onChanged: () => Promise<void> | void;
};

function BillingBadge({ session }: { session: TherapySession }) {
  if (session.billing === "pacote") return <span className="psych-badge">Pacote</span>;
  if (session.billing === "sem_cobranca") return <span className="psych-badge">Sem cobrança</span>;
  if (session.sale_item_id) return <span className="psych-badge psych-badge-ok">Cobrada no Caixa</span>;
  if (session.receivables?.status === "recebido") return <span className="psych-badge psych-badge-ok">Recebida</span>;
  if (session.receivables?.status === "pendente") return <span className="psych-badge psych-badge-open">A receber</span>;
  if (session.receivable_id) return <span className="psych-badge psych-badge-ok">Cobrada</span>;
  return <span className="psych-badge psych-badge-open">A cobrar</span>;
}

/** Sessões registradas, com a anotação (só do psicólogo responsável) e a exclusão. */
function SessionsTable({ sessions, patients, showPatient = false, onChanged }: SessionsTableProps) {
  const { user } = useAuth();
  const permissions = usePermissions("psicologia");
  const [noteOf, setNoteOf] = useState<TherapySession | null>(null);

  const patientOf = new Map(patients.map(item => [item.id, item]));

  async function handleDelete(session: TherapySession) {
    const own = session.receivable_id !== null;
    const confirmed = await appConfirm(
      `Excluir a sessão de ${formatDateBR(session.session_date)}?${
        own ? " A cobrança dela também será excluída, se ainda não foi recebida." : ""
      } A anotação da sessão, se houver, é apagada e não tem como recuperar.`,
      { title: "Excluir", confirmLabel: "Sim", cancelLabel: "Não", tone: "danger" }
    );

    if (!confirmed) return;

    try {
      await deleteSession(session.id);
      await onChanged();
    } catch (error) {
      await appAlert(error instanceof Error ? error.message : "Não foi possível excluir a sessão.");
    }
  }

  return (
    <>
      <div className="suppliers-table-wrapper">
        <table className="suppliers-table">
          <thead>
            <tr>
              <th>Data</th>
              {showPatient && <th>Paciente</th>}
              <th>Presença</th>
              <th>Atendimento</th>
              <th>Cobrança</th>
              <th>Valor</th>
              <th className="suppliers-actions-column">Ações</th>
            </tr>
          </thead>
          <tbody>
            {sessions.map(session => {
              const patient = patientOf.get(session.patient_id);
              const date = formatDateBR(session.session_date);

              return (
                <tr key={session.id}>
                  <td>{date}{session.start_time ? ` ${session.start_time}` : ""}</td>
                  {showPatient && (
                    <td>
                      <Link className="psych-link" to={`/psicologia/pacientes/${session.patient_id}`}>
                        {patient?.clients?.name ?? "—"}
                      </Link>
                    </td>
                  )}
                  <td>
                    {session.attendance === "falta"
                      ? <span className="psych-badge psych-badge-late">Faltou</span>
                      : "Compareceu"}
                  </td>
                  <td>{session.modality === "online" ? "Online" : "Presencial"}</td>
                  <td><BillingBadge session={session} /></td>
                  <td>{session.amount > 0 ? formatCurrency(session.amount) : "—"}</td>
                  <td className="suppliers-actions">
                    {patient?.psychologist_id === user?.id && (
                      <button
                        type="button"
                        className="suppliers-action-button"
                        title="Anotação da sessão"
                        aria-label={`Anotação da sessão de ${date}`}
                        onClick={() => setNoteOf(session)}
                      >
                        <NotebookPen size={16} />
                      </button>
                    )}
                    {permissions.canDelete && (
                      <button
                        type="button"
                        className="suppliers-action-button suppliers-action-danger"
                        title="Excluir sessão"
                        aria-label={`Excluir a sessão de ${date}`}
                        onClick={() => void handleDelete(session)}
                      >
                        <Trash2 size={16} />
                      </button>
                    )}
                  </td>
                </tr>
              );
            })}
          </tbody>
        </table>
      </div>

      {noteOf && <SessionNote session={noteOf} onClose={() => setNoteOf(null)} />}
    </>
  );
}

export default SessionsTable;
