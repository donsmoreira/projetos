import { useCallback, useMemo, useState } from "react";

import FilterSearchButton from "../../components/FilterSearchButton/FilterSearchButton";
import PrintButton from "../../components/PrintButton/PrintButton";
import { useAppliedFilters } from "../../hooks/useAppliedFilters";
import { useCompany } from "../../hooks/useCompany";
import { getFinancialReport, listPatients, listProfessionals, listSessions } from "../../services/psychologyService";
import type { Attendance, Patient } from "../../types/psychology";
import { formatCurrency } from "../../utils/currency";
import { formatDateBR } from "../../utils/entryBatch";
import { printReport } from "../../utils/printReport";

import { attendanceSummary, currentMonth, financialTotals } from "./reportUtils";
import { useLoad } from "./useLoad";

import "../CashBreaks/CashBreaks.css";
import "./Psychology.css";

type ReportKind = "atendimentos" | "financeiro";
type ReportFilters = { start: string; end: string; psychologist: string; patient: string; attendance: "" | Attendance };

const ATTENDANCE_LABELS: Record<Attendance, string> = { realizada: "Realizada", falta: "Falta" };
const RENEGOTIATED_NOTE = "foi renegociado: acompanhe no Contas a Receber";

const byName = (a: Patient, b: Patient) => (a.clients?.name ?? "").localeCompare(b.clients?.name ?? "", "pt-BR");

/** PSICOLOGIA → Relatórios: atendimentos e financeiro. Nada do prontuário entra aqui. */
function PsychReports() {
  const company = useCompany().active?.company;
  const [kind, setKind] = useState<ReportKind>("atendimentos");

  const [start, setStart] = useState(() => currentMonth().start);
  const [end, setEnd] = useState(() => currentMonth().end);
  const [psychologist, setPsychologist] = useState("");
  const [patient, setPatient] = useState("");
  const [attendance, setAttendance] = useState<"" | Attendance>("");

  // Os filtros só valem depois de clicar em Buscar
  const filters = useAppliedFilters<ReportFilters>({ start, end, psychologist, patient, attendance });
  const { start: from, end: to } = filters.applied;
  const invalidPeriod = !from || !to || from > to;

  const { data, loading, error } = useLoad(useCallback(async () => {
    const [patients, professionals, sessions, financial] = await Promise.all([
      listPatients(),
      listProfessionals(),
      invalidPeriod ? [] : listSessions({ start: from, end: to }),
      invalidPeriod ? [] : getFinancialReport(from, to)
    ]);

    return { patients: patients.sort(byName), professionals, sessions, financial, from, to };
  }, [from, to, invalidPeriod]));

  // Enquanto busca, os números são do período antigo: não mostra nem imprime
  const ready = Boolean(data) && !loading && !error && !invalidPeriod && data?.from === from && data?.to === to;

  const view = useMemo(() => {
    const { psychologist, patient, attendance } = filters.applied;
    const patients = (data?.patients ?? []).filter(item =>
      (!psychologist || item.psychologist_id === psychologist) && (!patient || item.id === patient));
    const byId = new Map(patients.map(item => [item.id, item]));
    const names = new Map((data?.professionals ?? []).map(item => [item.user_id, item.name]));

    const sessions = (data?.sessions ?? [])
      .filter(item => byId.has(item.patient_id) && (!attendance || item.attendance === attendance))
      .map(session => {
        const owner = byId.get(session.patient_id);
        return { session, patient: owner?.clients?.name ?? "", psychologist: names.get(owner?.psychologist_id ?? "") ?? "—" };
      })
      // Do mais antigo para o mais novo
      .reverse();

    const values = new Map((data?.financial ?? []).map(item => [item.patient_id, item]));
    const financial = patients.flatMap(item => {
      const row = values.get(item.id);
      const hasValue = row && [row.charged, row.paid, row.open_amount, row.renegotiated, row.to_charge].some(value => value !== 0);
      return row && hasValue ? [{ row, patient: item.clients?.name ?? "" }] : [];
    });

    return {
      sessions,
      summary: attendanceSummary(sessions.map(item => item.session)),
      seen: new Set(sessions.filter(item => item.session.attendance === "realizada").map(item => item.session.patient_id)).size,
      financial,
      totals: financialTotals(financial.map(item => item.row))
    };
  }, [data, filters.applied]);

  const isSessions = kind === "atendimentos";
  const empty = isSessions ? view.sessions.length === 0 : view.financial.length === 0;

  const attendanceTotals: [string, string][] = [
    ["Realizadas", String(view.summary.done)],
    ["Faltas", String(view.summary.missed)],
    ["Faltas sobre o total", view.summary.missedRate],
    ["Pacientes atendidos", String(view.seen)]
  ];
  const { totals } = view;

  function handlePrint() {
    if (!company || !data || !ready) return;

    const applied = filters.applied;
    const common: [string, string][] = [
      ["Período", `${formatDateBR(from)} a ${formatDateBR(to)}`],
      ["Psicólogo", data.professionals.find(item => item.user_id === applied.psychologist)?.name ?? "Todos"],
      ["Paciente", data.patients.find(item => item.id === applied.patient)?.clients?.name ?? "Todos"]
    ];

    if (isSessions) {
      printReport({
        company,
        title: "Relatório de atendimentos",
        filters: [...common, ["Presença", applied.attendance ? ATTENDANCE_LABELS[applied.attendance] : "Todas"]],
        summary: attendanceTotals,
        columns: [
          { label: "Data" }, { label: "Horário" }, { label: "Paciente", isLong: true }, { label: "Psicólogo", isLong: true },
          { label: "Presença" }, { label: "Modalidade" }
        ],
        rows: view.sessions.map(item => [
          formatDateBR(item.session.session_date),
          item.session.start_time || "—",
          item.patient,
          item.psychologist,
          ATTENDANCE_LABELS[item.session.attendance],
          item.session.modality === "online" ? "Online" : "Presencial"
        ])
      });
      return;
    }

    printReport({
      company,
      title: "Relatório financeiro da Psicologia",
      filters: [
        ...common,
        ["Devendo, vencido e a cobrar", "posição de hoje"],
        ...(totals.renegotiated > 0
          ? [["Observação", `${formatCurrency(totals.renegotiated)} ${RENEGOTIATED_NOTE}`] as [string, string]]
          : [])
      ],
      columns: [
        { label: "Paciente", isLong: true },
        { label: "Cobrado", isNumber: true },
        { label: "Recebido", isNumber: true },
        { label: "Devendo hoje", isNumber: true },
        { label: "Vencido", isNumber: true },
        { label: "A cobrar", isNumber: true }
      ],
      rows: view.financial.map(item => [
        item.patient,
        ...[item.row.charged, item.row.paid, item.row.open_amount, item.row.overdue, item.row.to_charge].map(formatCurrency)
      ]),
      footer: ["Total", ...[totals.charged, totals.paid, totals.open_amount, totals.overdue, totals.to_charge].map(formatCurrency)]
    });
  }

  return (
    <div className="breaks-page">
      <section className="breaks-header">
        <div>
          <h2>Relatórios da Psicologia</h2>
          <p>Sessões, faltas e valores por paciente. Nada do prontuário aparece aqui.</p>
        </div>

        <PrintButton onClick={handlePrint} disabled={!company || !ready || empty} />
      </section>

      <div className="psych-tabs" role="tablist" aria-label="Relatórios">
        {([["atendimentos", "Atendimentos"], ["financeiro", "Financeiro"]] as [ReportKind, string][]).map(([key, label]) => (
          <button
            key={key}
            type="button"
            role="tab"
            aria-selected={kind === key}
            className={kind === key ? "is-active" : ""}
            onClick={() => setKind(key)}
          >
            {label}
          </button>
        ))}
      </div>

      <form
        className="breaks-filters"
        onSubmit={event => {
          event.preventDefault();
          filters.apply();
        }}
      >
        <label>
          De
          <input type="date" value={start} onChange={event => setStart(event.target.value)} required />
        </label>

        <label>
          Até
          <input type="date" value={end} onChange={event => setEnd(event.target.value)} required />
        </label>

        <label>
          Psicólogo
          <select value={psychologist} onChange={event => setPsychologist(event.target.value)}>
            <option value="">Todos</option>
            {(data?.professionals ?? []).map(item => <option key={item.user_id} value={item.user_id}>{item.name}</option>)}
          </select>
        </label>

        <label>
          Paciente
          <select className="psych-patient-filter" value={patient} onChange={event => setPatient(event.target.value)}>
            <option value="">Todos</option>
            {(data?.patients ?? []).map(item => <option key={item.id} value={item.id}>{item.clients?.name}</option>)}
          </select>
        </label>

        {isSessions && (
          <label>
            Presença
            <select value={attendance} onChange={event => setAttendance(event.target.value as "" | Attendance)}>
              <option value="">Todas</option>
              <option value="realizada">Realizada</option>
              <option value="falta">Falta</option>
            </select>
          </label>
        )}

        <FilterSearchButton pending={filters.pending} />
      </form>

      {invalidPeriod ? (
        <div className="breaks-state breaks-state-error">A data inicial não pode ser maior que a final.</div>
      ) : error ? (
        <div className="breaks-state breaks-state-error">{error}</div>
      ) : !ready ? (
        <div className="breaks-state">Carregando...</div>
      ) : empty ? (
        <div className="breaks-state">
          {isSessions ? "Nenhuma sessão registrada com estes filtros." : "Nenhum valor com estes filtros."}
        </div>
      ) : isSessions ? (
        <>
          <div className="breaks-summary">
            {attendanceTotals.map(([label, value]) => <div key={label}><span>{label}</span><strong>{value}</strong></div>)}
          </div>

          <div className="breaks-table-wrapper psych-report-table">
            <table className="breaks-table">
              <thead>
                <tr>
                  <th>Data</th>
                  <th>Horário</th>
                  <th>Paciente</th>
                  <th>Psicólogo</th>
                  <th>Presença</th>
                  <th>Modalidade</th>
                </tr>
              </thead>
              <tbody>
                {view.sessions.map(({ session, patient, psychologist }) => (
                  <tr key={session.id}>
                    <td>{formatDateBR(session.session_date)}</td>
                    <td>{session.start_time || "—"}</td>
                    <td className="psych-report-name">{patient}</td>
                    <td>{psychologist}</td>
                    <td>
                      <span className={`psych-badge ${session.attendance === "falta" ? "psych-badge-late" : "psych-badge-ok"}`}>
                        {ATTENDANCE_LABELS[session.attendance]}
                      </span>
                    </td>
                    <td>{session.modality === "online" ? "Online" : "Presencial"}</td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
        </>
      ) : (
        <>
          <div className="breaks-table-wrapper psych-report-table">
            <table className="breaks-table">
              <thead>
                <tr>
                  <th>Paciente</th>
                  <th className="is-number">Cobrado</th>
                  <th className="is-number">Recebido</th>
                  <th className="is-number">Devendo hoje</th>
                  <th className="is-number">Vencido</th>
                  <th className="is-number">A cobrar</th>
                </tr>
              </thead>
              <tbody>
                {view.financial.map(({ row, patient }) => (
                  <tr key={row.patient_id}>
                    <td className="psych-report-name">{patient}</td>
                    <td className="is-number">{formatCurrency(row.charged)}</td>
                    <td className="is-number">{formatCurrency(row.paid)}</td>
                    <td className="is-number">{formatCurrency(row.open_amount)}</td>
                    <td className={`is-number ${row.overdue > 0 ? "is-expense" : ""}`}>{formatCurrency(row.overdue)}</td>
                    <td className="is-number">{formatCurrency(row.to_charge)}</td>
                  </tr>
                ))}
              </tbody>
              <tfoot>
                <tr>
                  <td>Total</td>
                  <td className="is-number">{formatCurrency(totals.charged)}</td>
                  <td className="is-number">{formatCurrency(totals.paid)}</td>
                  <td className="is-number">{formatCurrency(totals.open_amount)}</td>
                  <td className="is-number">{formatCurrency(totals.overdue)}</td>
                  <td className="is-number">{formatCurrency(totals.to_charge)}</td>
                </tr>
              </tfoot>
            </table>
          </div>

          <p className="psych-report-note">
            <b>Cobrado</b> e <b>Recebido</b> são do período; as outras colunas são de hoje. No cartão, conta o valor cheio
            no dia em que o paciente pagou, sem descontar a taxa. <b>A cobrar</b> são sessões feitas que ainda não viraram cobrança.
            {totals.renegotiated > 0 && ` ${formatCurrency(totals.renegotiated)} ${RENEGOTIATED_NOTE}.`}
          </p>
        </>
      )}
    </div>
  );
}

export default PsychReports;
