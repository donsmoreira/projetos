import { Check } from "lucide-react";

import { TASK_STATUS_LABELS } from "../../../types/psychClinical";
import type { TherapyGoal, TherapyTask } from "../../../types/psychClinical";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { useClinicalRows } from "../useClinicalRows";

import ClinicalForm from "./ClinicalForm";
import type { ClinicalField } from "./ClinicalForm";
import ClinicalSection, { RowActions } from "./ClinicalSection";

type TasksTabProps = {
  patientId: string;
  tasks: TherapyTask[];
  goals: TherapyGoal[];
  onChanged: () => Promise<void>;
};

function TaskBadge({ task }: { task: TherapyTask }) {
  if (task.status === "combinada" && task.due_on && task.due_on < todayISO()) {
    return <span className="psych-badge psych-badge-late">Prazo passou</span>;
  }

  const tone = { combinada: "psych-badge-open", feita: "psych-badge-ok", parcial: "", nao_feita: "" }[task.status];
  return <span className={`psych-badge ${tone}`}>{TASK_STATUS_LABELS[task.status]}</span>;
}

/** Tarefas combinadas com o paciente para entre as sessões. */
function TasksTab({ patientId, tasks, goals, onChanged }: TasksTabProps) {
  const rows = useClinicalRows<TherapyTask>("psych_tasks", patientId, onChanged);
  const { current } = rows;
  // As combinadas primeiro: são as que faltam conferir na próxima sessão
  const sorted = [...tasks.filter(task => task.status === "combinada"), ...tasks.filter(task => task.status !== "combinada")];

  const fields: ClinicalField[] = [
    { key: "description", label: "O que ficou combinado", type: "area", rows: 3, required: true },
    { key: "given_on", label: "Combinada em", type: "date", required: true },
    { key: "due_on", label: "Para quando (opcional)", type: "date" },
    { key: "status", label: "Situação", type: "select", options: Object.entries(TASK_STATUS_LABELS) },
    {
      key: "goal_id",
      label: "Objetivo do plano (opcional)",
      type: "select",
      options: [["", "Nenhum"], ...goals.map((goal): [string, string] => [goal.id, goal.title])]
    },
    { key: "outcome", label: "Como foi", type: "area", rows: 3, hint: "O que o paciente contou sobre a tarefa." }
  ];

  return (
    <>
      <ClinicalSection
        title="Tarefas entre as sessões"
        addLabel="Nova tarefa"
        onAdd={() => rows.open("novo")}
        empty={tasks.length === 0
          ? { title: "Nenhuma tarefa", text: "Anote o que ficou combinado com o paciente e confira na próxima sessão." }
          : null}
      >
        <div className="psych-cards">
          {sorted.map(task => {
            const goal = goals.find(item => item.id === task.goal_id);

            return (
              <article className="psych-card" key={task.id}>
                <header>
                  <div>
                    <strong>{task.description}</strong>
                    <small>
                      Combinada em {formatDateBR(task.given_on)}
                      {task.due_on && ` · para ${formatDateBR(task.due_on)}`}
                      {goal && ` · objetivo: ${goal.title}`}
                    </small>
                  </div>
                  <RowActions
                    name={`a tarefa ${task.description}`}
                    busy={rows.busy}
                    onEdit={() => rows.open(task)}
                    onDelete={() => rows.remove(task.id, "Excluir esta tarefa?")}
                  >
                    {task.status === "combinada" && (
                      <button
                        type="button"
                        className="suppliers-action-button"
                        title="Marcar como feita"
                        aria-label={`Marcar como feita: ${task.description}`}
                        disabled={rows.busy}
                        onClick={() => rows.change(task.id, { status: "feita" })}
                      >
                        <Check size={16} />
                      </button>
                    )}
                  </RowActions>
                </header>
                <div><TaskBadge task={task} /></div>
                {task.outcome && <p><b>Como foi:</b> {task.outcome}</p>}
              </article>
            );
          })}
        </div>
      </ClinicalSection>

      {rows.editing && (
        <ClinicalForm
          title={current ? "Editar tarefa" : "Nova tarefa"}
          fields={fields}
          initial={{
            description: current?.description ?? "",
            given_on: current?.given_on ?? todayISO(),
            due_on: current?.due_on ?? "",
            status: current?.status ?? "combinada",
            goal_id: current?.goal_id ?? "",
            outcome: current?.outcome ?? ""
          }}
          onSave={async values => {
            if (values.due_on && values.due_on < values.given_on) {
              throw new Error("O prazo precisa ser depois do dia em que a tarefa foi combinada.");
            }

            await rows.save(values);
          }}
          onClose={rows.close}
        />
      )}
    </>
  );
}

export default TasksTab;
