import { ASSESSMENT_KIND_LABELS } from "../../../types/psychClinical";
import type { Assessment } from "../../../types/psychClinical";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { useClinicalRows } from "../useClinicalRows";

import ClinicalForm from "./ClinicalForm";
import type { ClinicalField } from "./ClinicalForm";
import ClinicalSection, { RowActions } from "./ClinicalSection";

type AssessmentsTabProps = {
  patientId: string;
  assessments: Assessment[];
  onChanged: () => Promise<void>;
};

/** Avaliações feitas com o paciente: o que foi aplicado, o resultado e a conclusão. */
function AssessmentsTab({ patientId, assessments, onChanged }: AssessmentsTabProps) {
  const rows = useClinicalRows<Assessment>("psych_assessments", patientId, onChanged);
  const { current } = rows;

  const fields: ClinicalField[] = [
    { key: "assessed_on", label: "Data", type: "date", required: true, max: todayISO() },
    { key: "kind", label: "Tipo", type: "select", options: Object.entries(ASSESSMENT_KIND_LABELS) },
    { key: "title", label: "Nome da avaliação", type: "text", required: true, hint: "Ex.: Entrevista inicial, PHQ-9, GAD-7." },
    { key: "result", label: "Resultado ou pontuação", type: "area", rows: 2, hint: "O sistema não traz testes prontos nem calcula pontos: anote o resultado." },
    { key: "conclusion", label: "Conclusão", type: "area", rows: 5 }
  ];

  return (
    <>
      <ClinicalSection
        title="Avaliações"
        addLabel="Nova avaliação"
        onAdd={() => rows.open("novo")}
        empty={assessments.length === 0
          ? { title: "Nenhuma avaliação", text: "Registre entrevistas, escalas e testes aplicados, com o resultado e a conclusão." }
          : null}
      >
        <div className="psych-cards">
          {assessments.map(item => (
            <article className="psych-card" key={item.id}>
              <header>
                <div>
                  <strong>{item.title}</strong>
                  <small>{formatDateBR(item.assessed_on)} · {ASSESSMENT_KIND_LABELS[item.kind]}</small>
                </div>
                <RowActions
                  name={`a avaliação ${item.title}`}
                  busy={rows.busy}
                  onEdit={() => rows.open(item)}
                  onDelete={() => rows.remove(item.id, `Excluir a avaliação "${item.title}" de ${formatDateBR(item.assessed_on)}?`)}
                />
              </header>
              {item.result && <p><b>Resultado:</b> {item.result}</p>}
              {item.conclusion && <p><b>Conclusão:</b> {item.conclusion}</p>}
            </article>
          ))}
        </div>
      </ClinicalSection>

      {rows.editing && (
        <ClinicalForm
          title={current ? "Editar avaliação" : "Nova avaliação"}
          fields={fields}
          initial={{
            assessed_on: current?.assessed_on ?? todayISO(),
            kind: current?.kind ?? "entrevista",
            title: current?.title ?? "",
            result: current?.result ?? "",
            conclusion: current?.conclusion ?? ""
          }}
          onSave={async values => {
            if (values.assessed_on > todayISO()) throw new Error("A data da avaliação não pode ser no futuro.");
            await rows.save(values);
          }}
          onClose={rows.close}
        />
      )}
    </>
  );
}

export default AssessmentsTab;
