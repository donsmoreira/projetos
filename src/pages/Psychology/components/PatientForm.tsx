import { useCallback, useState } from "react";
import type { FormEvent } from "react";

import CurrencyInput from "../../../components/CurrencyInput/CurrencyInput";
import { appConfirm } from "../../../components/Dialog/dialog";
import ManagementAccountSelect from "../../../components/ManagementAccountSelect/ManagementAccountSelect";
import SearchSelect from "../../../components/SearchSelect/SearchSelect";
import { useAuth } from "../../../contexts/AuthContext";
import { listClients } from "../../../services/clientsService";
import { savePatient } from "../../../services/psychologyService";
import { BILLING_MODE_LABELS, PATIENT_STATUS_LABELS } from "../../../types/psychology";
import type { BillingMode, Patient, PatientFormData, PatientStatus, Professional } from "../../../types/psychology";
import { todayISO } from "../../../utils/entryBatch";
import { useLoad } from "../useLoad";

type PatientFormProps = {
  patient: Patient | null;
  /** Paciente novo que veio de uma consulta da Agenda */
  initial?: { clientId: string; psychologistId: string };
  /** Clientes que já são pacientes (não aparecem na lista) */
  usedClientIds?: string[];
  professionals: Professional[];
  onCancel: () => void;
  onSaved: () => Promise<void> | void;
};

/** Cadastro do paciente: dados da agenda e da cobrança. Nada clínico entra aqui. */
function PatientForm({ patient, initial, usedClientIds = [], professionals, onCancel, onSaved }: PatientFormProps) {
  const { user } = useAuth();
  const clients = useLoad(useCallback(() => (patient ? Promise.resolve([]) : listClients()), [patient]));

  const [form, setForm] = useState<PatientFormData>(() => ({
    clientId: patient?.client_id ?? initial?.clientId ?? "",
    psychologistId: patient?.psychologist_id
      ?? professionals.find(item => item.user_id === initial?.psychologistId)?.user_id
      ?? (professionals.length === 1 ? professionals[0].user_id : ""),
    status: patient?.status ?? "ativo",
    startedOn: patient ? patient.started_on ?? "" : todayISO(),
    billingMode: patient?.billing_mode ?? "sessao",
    sessionPrice: patient?.session_price ?? 0,
    sessionMinutes: patient?.session_minutes ?? 50,
    managementAccountId: patient?.management_account_id ?? "",
    managementAccountPath: patient?.management_account_path ?? "",
    guardianName: patient?.guardian_name ?? "",
    guardianPhone: patient?.guardian_phone ?? "",
    emergencyContact: patient?.emergency_contact ?? ""
  }));
  const [saving, setSaving] = useState(false);
  const [errorMessage, setErrorMessage] = useState("");

  function update(values: Partial<PatientFormData>) {
    setForm(current => ({ ...current, ...values }));
    setErrorMessage("");
  }

  const options = (clients.data ?? [])
    .filter(client => client.active && !usedClientIds.includes(client.id))
    .map(client => ({ value: client.id, label: client.name }));

  // O psicólogo atual pode ter saído da empresa
  const currentMissing = Boolean(patient) && !professionals.some(item => item.user_id === patient?.psychologist_id);

  async function handleSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();

    if (!form.clientId) {
      setErrorMessage("Escolha o cliente.");
      return;
    }

    if (!form.psychologistId) {
      setErrorMessage("Escolha o psicólogo responsável.");
      return;
    }

    if (patient && form.psychologistId !== patient.psychologist_id) {
      const name = professionals.find(item => item.user_id === form.psychologistId)?.name ?? "o novo psicólogo";
      const confirmed = await appConfirm(
        `Transferir o paciente para ${name}? ${name} passa a ler o prontuário e as anotações${
          patient.psychologist_id === user?.id ? ", e você deixa de ter acesso" : ""
        }.`,
        { title: "Transferir paciente", confirmLabel: "Transferir", tone: "warning" }
      );

      if (!confirmed) return;
    }

    try {
      setSaving(true);
      await savePatient(patient?.id ?? null, form);
      await onSaved();
    } catch (error) {
      setErrorMessage(error instanceof Error ? error.message : "Não foi possível salvar o paciente.");
    } finally {
      setSaving(false);
    }
  }

  return (
    <form className="arc-form" onSubmit={handleSubmit}>
      <div className="arc-form-grid">
        <div className="arc-field arc-field-full">
          <span className="arc-field-label">Cliente</span>
          {patient ? (
            <input type="text" value={patient.clients?.name ?? ""} disabled aria-label="Cliente" />
          ) : (
            <SearchSelect
              label="Cliente"
              value={form.clientId}
              options={options}
              onChange={clientId => update({ clientId })}
              placeholder={clients.loading ? "Carregando..." : "Escolha o cliente"}
              emptyText="Nenhum cliente disponível. Cadastre em Cadastros > Clientes."
            />
          )}
          {clients.error && <small className="arc-hint">{clients.error}</small>}
        </div>

        <div className="arc-field">
          <label htmlFor="patient-psychologist">Psicólogo responsável</label>
          <select
            id="patient-psychologist"
            value={form.psychologistId}
            onChange={event => update({ psychologistId: event.target.value })}
            required
          >
            <option value="">Escolha</option>
            {currentMissing && <option value={patient?.psychologist_id}>Psicólogo sem acesso à tela</option>}
            {professionals.map(item => <option key={item.user_id} value={item.user_id}>{item.name}</option>)}
          </select>
          <small className="arc-hint">Só esta pessoa lê o prontuário e as anotações.</small>
        </div>

        <div className="arc-field">
          <label htmlFor="patient-status">Situação</label>
          <select
            id="patient-status"
            value={form.status}
            onChange={event => update({ status: event.target.value as PatientStatus })}
          >
            {Object.entries(PATIENT_STATUS_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="patient-billing">Forma de cobrança</label>
          <select
            id="patient-billing"
            value={form.billingMode}
            onChange={event => update({ billingMode: event.target.value as BillingMode })}
          >
            {Object.entries(BILLING_MODE_LABELS).map(([value, label]) => <option key={value} value={value}>{label}</option>)}
          </select>
        </div>

        <div className="arc-field">
          <label htmlFor="patient-price">Valor da sessão</label>
          <CurrencyInput id="patient-price" value={form.sessionPrice} onChange={sessionPrice => update({ sessionPrice })} />
        </div>

        <div className="arc-field">
          <label htmlFor="patient-minutes">Duração (minutos)</label>
          <input
            id="patient-minutes"
            type="number"
            min={5}
            max={600}
            value={form.sessionMinutes || ""}
            onChange={event => update({ sessionMinutes: Number(event.target.value) })}
            required
          />
        </div>

        <div className="arc-field">
          <label htmlFor="patient-start">Início do acompanhamento</label>
          <input
            id="patient-start"
            type="date"
            value={form.startedOn}
            onChange={event => update({ startedOn: event.target.value })}
          />
        </div>

        <div className="arc-field arc-field-full">
          <label htmlFor="patient-account">Conta gerencial das cobranças <small>· opcional</small></label>
          <ManagementAccountSelect
            id="patient-account"
            type="receita"
            value={form.managementAccountId}
            onChange={(managementAccountId, managementAccountPath) => update({ managementAccountId, managementAccountPath })}
          />
        </div>

        <div className="arc-field">
          <label htmlFor="patient-guardian">Responsável legal <small>· opcional</small></label>
          <input
            id="patient-guardian"
            type="text"
            maxLength={120}
            value={form.guardianName}
            onChange={event => update({ guardianName: event.target.value })}
          />
        </div>

        <div className="arc-field">
          <label htmlFor="patient-guardian-phone">Telefone do responsável <small>· opcional</small></label>
          <input
            id="patient-guardian-phone"
            type="tel"
            maxLength={30}
            value={form.guardianPhone}
            onChange={event => update({ guardianPhone: event.target.value })}
          />
        </div>

        <div className="arc-field arc-field-full">
          <label htmlFor="patient-emergency">Contato de emergência <small>· opcional</small></label>
          <input
            id="patient-emergency"
            type="text"
            maxLength={160}
            placeholder="Nome e telefone"
            value={form.emergencyContact}
            onChange={event => update({ emergencyContact: event.target.value })}
          />
        </div>
      </div>

      {errorMessage && <div className="arc-form-error">{errorMessage}</div>}

      <div className="arc-form-actions">
        <button type="button" className="arc-button arc-button-secondary" onClick={onCancel} disabled={saving}>
          Cancelar
        </button>
        <button type="submit" className="arc-button arc-button-primary" disabled={saving}>
          {saving ? "Salvando..." : "Salvar paciente"}
        </button>
      </div>
    </form>
  );
}

export default PatientForm;
