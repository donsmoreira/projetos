import { GOAL_STATUS_LABELS } from "../../../types/psychClinical";
import type { GoalStatus, TherapyGoal, TherapyTask } from "../../../types/psychClinical";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { useClinicalRows } from "../useClinicalRows";

import ClinicalForm from "./ClinicalForm";
import type { ClinicalField } from "./ClinicalForm";
import ClinicalSection, { RowActions } from "./ClinicalSection";

type GoalsTabProps = {
  patientId: string;
  goals: TherapyGoal[];
  tasks: TherapyTask[];
  onChanged: () => Promise<void>;
};

const STATUS_ORDER: GoalStatus[] = ["andamento", "pausado", "alcancado"];

const FIELDS: ClinicalField[] = [
  { key: "title", label: "Objetivo", type: "text", required: true, hint: "Ex.: Reduzir as crises de ansiedade no trabalho." },
  { key: "strategy", label: "Como trabalhar (estratégias e intervenções)", type: "area", rows: 4 },
  { key: "status", label: "Situação", type: "select", options: Object.entries(GOAL_STATUS_LABELS) },
  {
    key: "progress",
    label: "Progresso",
    type: "select",
    options: Array.from({ length: 11 }, (_, index) => [String(index * 10), `${index * 10}%`]),
    hint: "Objetivo alcançado fica em 100%."
  },
  { key: "started_on", label: "Início", type: "date", required: true },
  { key: "review_on", label: "Rever em (opcional)", type: "date" },
  { key: "notes", label: "Evolução e observações", type: "area", rows: 4 }
];

/** Plano terapêutico: os objetivos do tratamento, como trabalhar cada um e o progresso. */
function GoalsTab({ patientId, goals, tasks, onChanged }: GoalsTabProps) {
  const rows = useClinicalRows<TherapyGoal>("psych_goals", patientId, onChanged);
  const { current } = rows;
  const today = todayISO();
  const sorted = STATUS_ORDER.flatMap(status => goals.filter(goal => goal.status === status));

  return (
    <>
      <ClinicalSection
        title="Plano terapêutico"
        addLabel="Novo objetivo"
        onAdd={() => rows.open("novo")}
        empty={goals.length === 0
          ? { title: "Nenhum objetivo", text: "Monte o plano com os objetivos do tratamento e acompanhe o progresso de cada um." }
          : null}
      >
        <div className="psych-cards">
          {sorted.map(goal => {
            const linked = tasks.filter(task => task.goal_id === goal.id);
            const done = linked.filter(task => task.status === "feita").length;
            const late = goal.status === "andamento" && goal.review_on !== null && goal.review_on < today;

            return (
              <article className="psych-card" key={goal.id}>
                <header>
                  <div>
                    <strong>{goal.title}</strong>
                    <small>
                      Desde {formatDateBR(goal.started_on)}
                      {goal.review_on && ` · rever em ${formatDateBR(goal.review_on)}`}
                      {linked.length > 0 && ` · tarefas feitas: ${done} de ${linked.length}`}
                    </small>
                  </div>
                  <RowActions
                    name={`o objetivo ${goal.title}`}
                    busy={rows.busy}
                    onEdit={() => rows.open(goal)}
                    onDelete={() => rows.remove(goal.id, `Excluir o objetivo "${goal.title}"?${
                      linked.length > 0 ? " As tarefas ligadas a ele continuam na aba Tarefas." : ""
                    }`)}
                  />
                </header>

                <div className="psych-progress">
                  <span className={`psych-badge ${goal.status === "alcancado" ? "psych-badge-ok" : ""}`}>
                    {GOAL_STATUS_LABELS[goal.status]}
                  </span>
                  {late && <span className="psych-badge psych-badge-open">Hora de rever</span>}
                  <progress max={100} value={goal.progress} aria-label={`Progresso: ${goal.progress}%`} />
                  <b>{goal.progress}%</b>
                </div>

                {goal.strategy && <p><b>Como trabalhar:</b> {goal.strategy}</p>}
                {goal.notes && <p><b>Evolução:</b> {goal.notes}</p>}
              </article>
            );
          })}
        </div>
      </ClinicalSection>

      {rows.editing && (
        <ClinicalForm
          title={current ? "Editar objetivo" : "Novo objetivo"}
          fields={FIELDS}
          initial={{
            title: current?.title ?? "",
            strategy: current?.strategy ?? "",
            status: current?.status ?? "andamento",
            progress: String(current?.progress ?? 0),
            started_on: current?.started_on ?? today,
            review_on: current?.review_on ?? "",
            notes: current?.notes ?? ""
          }}
          onSave={async values => {
            if (values.review_on && values.review_on < values.started_on) {
              throw new Error("A data de rever precisa ser depois do início.");
            }

            await rows.save({ ...values, progress: values.status === "alcancado" ? 100 : Number(values.progress) });
          }}
          onClose={rows.close}
        />
      )}
    </>
  );
}

export default GoalsTab;
