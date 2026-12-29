import { useCallback, useState } from "react";
import { Link, useParams } from "react-router-dom";

import { Trash2 } from "lucide-react";

import { appAlert, appConfirm } from "../../components/Dialog/dialog";
import Modal from "../../components/Modal/Modal";
import { useAuth } from "../../contexts/AuthContext";
import { usePermissions } from "../../hooks/useCompany";
import {
  deletePackage,
  getPatient,
  getRecord,
  listAppointmentsToRegister,
  listCharges,
  listPackages,
  listProfessionals,
  listSessions
} from "../../services/psychologyService";
import { getClinicalData } from "../../services/psychClinicalService";
import { BILLING_MODE_LABELS, PATIENT_STATUS_LABELS } from "../../types/psychology";
import type { Appointment } from "../../types/appointment";
import type { ChargeResult, SessionPackage } from "../../types/psychology";
import { formatCurrency } from "../../utils/currency";
import { formatDateBR, todayISO } from "../../utils/entryBatch";
import { addDays, fromISO, toISO } from "../Agenda/agendaUtils";

import AgendaWaiting from "./components/AgendaWaiting";
import AssessmentsTab from "./components/AssessmentsTab";
import ChargesTable from "./components/ChargesTable";
import GoalsTab from "./components/GoalsTab";
import MoodTab from "./components/MoodTab";
import NewSession from "./components/NewSession";
import PackageForm from "./components/PackageForm";
import PatientForm from "./components/PatientForm";
import RecordTab from "./components/RecordTab";
import ScheduleForm from "./components/ScheduleForm";
import SessionForm from "./components/SessionForm";
import SessionsTable from "./components/SessionsTable";
import SettleCharge from "./components/SettleCharge";
import TasksTab from "./components/TasksTab";
import { useGuardedClose } from "./useGuardedClose";
import { useChargeFollowUp } from "./useChargeFollowUp";
import { useLoad } from "./useLoad";

import "../Suppliers/Suppliers.css";
import "./Psychology.css";

type Tab = "prontuario" | "avaliacoes" | "plano" | "tarefas" | "humor" | "sessoes" | "pacotes" | "cobrancas";
type OpenModal = "editar" | "sessao" | "agendar" | "pacote" | null;

/** Página do paciente: prontuário, avaliações, plano, tarefas e humor (só o psicólogo dele), sessões, pacotes e cobranças. */
function PatientPage({ id }: { id: string }) {
  const { user } = useAuth();
  const permissions = usePermissions("psicologia");
  const agendaPermissions = usePermissions("agenda");
  const userId = user?.id;

  const { data, loading, error, reload } = useLoad(useCallback(async () => {
    const patient = await getPatient(id);
    if (!patient) return null;

    const today = fromISO(todayISO());
    const mine = patient.psychologist_id === userId;
    const [professionals, sessions, packages, charges, record, clinical, waiting] = await Promise.all([
      listProfessionals(),
      listSessions({ patientId: id }),
      listPackages(id),
      listCharges(id),
      mine ? getRecord(id) : Promise.resolve(null),
      mine ? getClinicalData(id) : Promise.resolve(null),
      // Um ano para trás, para não esquecer nenhuma; 60 dias para a frente
      listAppointmentsToRegister(toISO(addDays(today, -365)), toISO(addDays(today, 60)), patient.client_id)
    ]);

    return { patient, professionals, sessions, packages, charges, record, clinical, waiting };
  }, [id, userId]));

  const [chosenTab, setChosenTab] = useState<Tab | null>(null);
  const [modal, setModal] = useState<OpenModal>(null);
  // Consulta da Agenda sendo finalizada; null = escolhe na janela
  const [appointment, setAppointment] = useState<Appointment | null>(null);
  const { followUp, settling, closeSettling } = useChargeFollowUp(reload);

  const closeModal = () => setModal(null);
  const { setDirty, guardedClose } = useGuardedClose(closeModal);

  if (!data) {
    return (
      <div className="suppliers-page">
        <section className="suppliers-content">
          <div className={`suppliers-state ${error ? "suppliers-state-error" : ""}`}>
            {error || (loading ? "Carregando paciente..." : "Paciente não encontrado.")}
          </div>
          <Link className="psych-link" to="/psicologia/pacientes">Voltar para Pacientes</Link>
        </section>
      </div>
    );
  }

  const { patient, professionals, sessions, packages, charges, record, clinical, waiting } = data;
  const tab = chosenTab ?? (record ? "prontuario" : "sessoes");
  const name = patient.clients?.name ?? "Paciente";
  const psychologist = professionals.find(item => item.user_id === patient.psychologist_id)?.name ?? "Sem acesso à tela";

  const info: [string, string][] = [
    ["Psicólogo responsável", psychologist],
    ["Situação", PATIENT_STATUS_LABELS[patient.status]],
    ["Cobrança", `${BILLING_MODE_LABELS[patient.billing_mode]} · ${formatCurrency(patient.session_price)}`],
    ["Telefone", patient.clients?.phone || "—"],
    ["Início", patient.started_on ? formatDateBR(patient.started_on) : "—"]
  ];

  if (patient.guardian_name) info.push(["Responsável legal", [patient.guardian_name, patient.guardian_phone].filter(Boolean).join(" · ")]);
  if (patient.emergency_contact) info.push(["Contato de emergência", patient.emergency_contact]);

  async function handleDeletePackage(item: SessionPackage) {
    const confirmed = await appConfirm(
      `Excluir o pacote de ${item.sessions_total} ${item.sessions_total === 1 ? "sessão" : "sessões"}? A cobrança de ${formatCurrency(item.amount)} também será excluída, com todas as parcelas.`,
      { title: "Excluir", confirmLabel: "Sim", cancelLabel: "Não", tone: "danger" }
    );

    if (!confirmed) return;

    try {
      await deletePackage(item.id);
      await reload();
    } catch (reason) {
      await appAlert(reason instanceof Error ? reason.message : "Não foi possível excluir o pacote.");
    }
  }

  const sessionProps = {
    patient,
    onCancel: guardedClose,
    onDirtyChange: setDirty,
    onSaved: async (charge: ChargeResult | null) => {
      closeModal();
      setChosenTab("sessoes");
      await followUp(charge);
    }
  };

  const tabs: [Tab, string][] = [
    ["prontuario", "Prontuário"],
    ...(clinical ? [
      ["avaliacoes", `Avaliações (${clinical.assessments.length})`],
      ["plano", `Plano terapêutico (${clinical.goals.length})`],
      ["tarefas", `Tarefas (${clinical.tasks.length})`],
      ["humor", `Humor (${clinical.moods.length})`]
    ] as [Tab, string][] : []),
    ["sessoes", `Sessões (${sessions.length})`],
    ["pacotes", `Pacotes (${packages.length})`],
    ["cobrancas", `Cobranças (${charges.length})`]
  ];

  return (
    <div className="suppliers-page">
      <section className="suppliers-header">
        <div>
          <h2>{name}</h2>
          <p><Link className="psych-link" to="/psicologia/pacientes">Voltar para Pacientes</Link></p>
        </div>

        <div className="psych-buttons">
          {permissions.canUpdate && (
            <button type="button" className="arc-button arc-button-secondary" onClick={() => setModal("editar")}>
              Editar cadastro
            </button>
          )}
          {agendaPermissions.canCreate && (
            <button type="button" className="arc-button arc-button-secondary" onClick={() => setModal("agendar")}>
              Agendar
            </button>
          )}
          {permissions.canCreate && (
            <button type="button" className="suppliers-new-button" onClick={() => {
              setAppointment(null);
              setModal("sessao");
            }}>
              Registrar sessão
            </button>
          )}
        </div>
      </section>

      <section className="suppliers-content">
        <dl className="psych-info">
          {info.map(([label, value]) => <div key={label}><dt>{label}</dt><dd>{value}</dd></div>)}
        </dl>
      </section>

      <section className="suppliers-content">
        <div className="psych-tabs">
          {tabs.map(([key, label]) => (
            <button
              key={key}
              type="button"
              className={tab === key ? "is-active" : ""}
              aria-pressed={tab === key}
              onClick={() => setChosenTab(key)}
            >
              {label}
            </button>
          ))}
        </div>

        {error && <div className="suppliers-state suppliers-state-error">{error}</div>}

        {/* Continua montado ao trocar de aba, para não perder texto ainda não salvo */}
        {record && <div hidden={tab !== "prontuario"}><RecordTab patientId={patient.id} initial={record} /></div>}

        {tab === "prontuario" && !record && (
          <div className="suppliers-empty">
            <h3>Prontuário sigiloso</h3>
            <p>Só {psychologist}, psicólogo responsável, tem acesso ao prontuário, às avaliações, ao plano, às tarefas, ao humor e às anotações.</p>
          </div>
        )}

        {clinical && tab === "avaliacoes" && (
          <AssessmentsTab patientId={patient.id} assessments={clinical.assessments} onChanged={reload} />
        )}
        {clinical && tab === "plano" && (
          <GoalsTab patientId={patient.id} goals={clinical.goals} tasks={clinical.tasks} onChanged={reload} />
        )}
        {clinical && tab === "tarefas" && (
          <TasksTab patientId={patient.id} tasks={clinical.tasks} goals={clinical.goals} onChanged={reload} />
        )}
        {clinical && tab === "humor" && <MoodTab patientId={patient.id} moods={clinical.moods} onChanged={reload} />}

        {tab === "sessoes" && waiting.length > 0 && (
          <>
            <div className="psych-section-head"><h3>Na Agenda, para finalizar ({waiting.length})</h3></div>
            <AgendaWaiting
              rows={waiting.map(item => ({ appointment: item, patient }))}
              professionals={professionals}
              onDeleted={reload}
              onFinish={row => {
                setAppointment(row.appointment);
                setModal("sessao");
              }}
            />
            <div className="psych-section-head"><h3>Sessões registradas</h3></div>
          </>
        )}

        {tab === "sessoes" && (sessions.length === 0 ? (
          <div className="suppliers-empty">
            <h3>Nenhuma sessão registrada</h3>
            <p>Use "Registrar sessão" depois do atendimento.</p>
          </div>
        ) : <SessionsTable sessions={sessions} patients={[patient]} onChanged={reload} />)}

        {tab === "pacotes" && (
          <>
            <div className="psych-section-head">
              <h3>Pacotes de sessões</h3>
              {permissions.canCreate && (
                <button type="button" className="arc-button arc-button-primary" onClick={() => setModal("pacote")}>
                  Vender pacote
                </button>
              )}
            </div>

            {packages.length === 0 ? (
              <div className="suppliers-empty">
                <h3>Nenhum pacote</h3>
                <p>O pacote é pago antes e cada sessão desconta uma do saldo.</p>
              </div>
            ) : (
              <div className="suppliers-table-wrapper">
                <table className="suppliers-table">
                  <thead>
                    <tr>
                      <th>Vendido em</th>
                      <th>Valor</th>
                      <th>Usadas</th>
                      <th>Restam</th>
                      <th className="suppliers-actions-column">Ações</th>
                    </tr>
                  </thead>
                  <tbody>
                    {packages.map(item => (
                      <tr key={item.id}>
                        <td>{formatDateBR(item.sold_on)}</td>
                        <td>{formatCurrency(item.amount)}</td>
                        <td>{item.sessions_used} de {item.sessions_total}</td>
                        <td>{item.sessions_total - item.sessions_used}</td>
                        <td className="suppliers-actions">
                          {permissions.canDelete && item.sessions_used === 0 && (
                            <button
                              type="button"
                              className="suppliers-action-button suppliers-action-danger"
                              title="Excluir pacote"
                              aria-label={`Excluir o pacote de ${item.sessions_total} sessões`}
                              onClick={() => void handleDeletePackage(item)}
                            >
                              <Trash2 size={16} />
                            </button>
                          )}
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            )}
          </>
        )}

        {tab === "cobrancas" && (charges.length === 0 ? (
          <div className="suppliers-empty">
            <h3>Nenhuma cobrança</h3>
            <p>As sessões a cobrar ficam em Cobrança e recibos.</p>
          </div>
        ) : <ChargesTable charges={charges} onChanged={reload} />)}
      </section>

      {modal === "editar" && (
        <Modal title="Editar paciente" subtitle={name} onClose={closeModal} width={760}>
          <PatientForm
            patient={patient}
            professionals={professionals}
            onCancel={closeModal}
            onSaved={async () => {
              closeModal();
              await reload();
            }}
          />
        </Modal>
      )}

      {modal === "sessao" && (
        <Modal title={appointment ? "Finalizar sessão" : "Registrar sessão"} subtitle={name} onClose={guardedClose} width={720}>
          {appointment ? <SessionForm {...sessionProps} appointment={appointment} /> : <NewSession {...sessionProps} />}
        </Modal>
      )}

      {modal === "agendar" && (
        <Modal title="Agendar sessão" subtitle={`${name} · vai para a Agenda`} onClose={closeModal} width={620}>
          <ScheduleForm
            patient={patient}
            onCancel={closeModal}
            onSaved={async count => {
              closeModal();
              await reload();
              await appAlert(count === 1 ? "Sessão agendada." : `${count} sessões agendadas.`, { title: "Agenda", tone: "info" });
            }}
          />
        </Modal>
      )}

      {modal === "pacote" && (
        <Modal title="Vender pacote" subtitle={name} onClose={closeModal} width={720}>
          <PackageForm
            patient={patient}
            onCancel={closeModal}
            onSaved={async charge => {
              closeModal();
              await followUp(charge);
            }}
          />
        </Modal>
      )}

      {settling && <SettleCharge receivableId={settling} onClose={closeSettling} onReceived={reload} />}
    </div>
  );
}

/** Um paciente por vez: trocar de endereço começa a página do zero. */
function PatientDetail() {
  const { id = "" } = useParams();
  return <PatientPage key={id} id={id} />;
}

export default PatientDetail;
