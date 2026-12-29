import { useCallback, useState } from "react";

import { appConfirm } from "../../../components/Dialog/dialog";
import { listAppointmentsToRegister } from "../../../services/psychologyService";
import type { ChargeResult, Patient } from "../../../types/psychology";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { addDays, fromISO, toISO } from "../../Agenda/agendaUtils";
import { useLoad } from "../useLoad";

import SessionForm from "./SessionForm";

type NewSessionProps = {
  patient: Patient;
  onCancel: () => void;
  onDirtyChange: (dirty: boolean) => void;
  onSaved: (charge: ChargeResult | null) => Promise<void> | void;
};

/** Registrar sessão: puxa um horário da Agenda ou registra sem agendamento. */
function NewSession({ patient, onCancel, onDirtyChange, onSaved }: NewSessionProps) {
  const { data, loading, error } = useLoad(useCallback(() => {
    const today = todayISO();
    return listAppointmentsToRegister(toISO(addDays(fromISO(today), -365)), today, patient.client_id);
  }, [patient.client_id]));

  // null = ainda não escolheu: vale o horário de hoje, se houver
  const [chosen, setChosen] = useState<string | null>(null);
  const [dirty, setDirty] = useState(false);

  if (loading && !data) return <div className="suppliers-state">Procurando na Agenda...</div>;

  const waiting = [...(data ?? [])].reverse();
  const selected = chosen ?? waiting.find(item => item.appointment_date === todayISO())?.id ?? "";

  function changeDirty(value: boolean) {
    setDirty(value);
    onDirtyChange(value);
  }

  async function choose(id: string) {
    if (dirty && !await appConfirm("A anotação escrita será apagada ao trocar o horário. Trocar mesmo assim?", {
      title: "Trocar horário",
      confirmLabel: "Trocar",
      tone: "warning"
    })) return;

    changeDirty(false);
    setChosen(id);
  }

  return (
    <>
      {waiting.length > 0 && (
        <div className="arc-form psych-from-agenda">
          <div className="arc-field">
            <label htmlFor="session-appointment">Puxar da Agenda</label>
            <select id="session-appointment" value={selected} onChange={event => void choose(event.target.value)}>
              <option value="">Sessão que não estava na Agenda</option>
              {waiting.map(item => (
                <option key={item.id} value={item.id}>
                  {[formatDateBR(item.appointment_date), item.all_day ? "" : `${item.start_time} às ${item.end_time}`, item.title]
                    .filter(Boolean).join(" · ")}
                </option>
              ))}
            </select>
          </div>
        </div>
      )}

      {error && <small className="arc-hint">Não foi possível consultar a Agenda: {error}</small>}

      <SessionForm
        key={selected}
        patient={patient}
        appointment={waiting.find(item => item.id === selected) ?? null}
        onCancel={onCancel}
        onDirtyChange={changeDirty}
        onSaved={onSaved}
      />
    </>
  );
}

export default NewSession;
