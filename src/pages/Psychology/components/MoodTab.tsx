import { CartesianGrid, Line, LineChart, ResponsiveContainer, Tooltip, XAxis, YAxis } from "recharts";

import { CHART_COLORS } from "../../../constants/chartPalette";
import { MOOD_LABELS } from "../../../types/psychClinical";
import type { MoodEntry } from "../../../types/psychClinical";
import { formatDateBR, todayISO } from "../../../utils/entryBatch";
import { useClinicalRows } from "../useClinicalRows";

import ClinicalForm from "./ClinicalForm";
import type { ClinicalField } from "./ClinicalForm";
import ClinicalSection, { RowActions } from "./ClinicalSection";

type MoodTabProps = {
  patientId: string;
  moods: MoodEntry[];
  onChanged: () => Promise<void>;
};

const SCORES = [5, 4, 3, 2, 1];
/** Mais do que isto, os pontos do gráfico se encostam */
const CHART_LIMIT = 40;

/** Registro de humor: como o paciente está ao longo do tempo. */
function MoodTab({ patientId, moods, onChanged }: MoodTabProps) {
  const rows = useClinicalRows<MoodEntry>("psych_moods", patientId, onChanged);
  const { current } = rows;
  // A lista vem do mais novo para o mais antigo; o gráfico vai no sentido do tempo
  const points = moods.slice(0, CHART_LIMIT).reverse();
  const dateOf = (id: string) => formatDateBR(points.find(item => item.id === id)?.registered_on ?? "");

  const fields: ClinicalField[] = [
    { key: "registered_on", label: "Data", type: "date", required: true, max: todayISO() },
    { key: "score", label: "Como estava", type: "select", options: SCORES.map(score => [String(score), MOOD_LABELS[score]]) },
    { key: "note", label: "Observação (opcional)", type: "area", rows: 3 }
  ];

  return (
    <>
      <ClinicalSection
        title="Registro de humor"
        addLabel="Registrar humor"
        onAdd={() => rows.open("novo")}
        empty={moods.length === 0
          ? { title: "Nenhum registro", text: "Anote como o paciente está em cada sessão para ver a evolução no gráfico." }
          : null}
      >
        {points.length > 1 && (
          <figure className="psych-mood-chart">
            <figcaption>
              {moods.length > CHART_LIMIT ? `Evolução dos últimos ${CHART_LIMIT} registros` : "Evolução"}
            </figcaption>
            <ResponsiveContainer width="100%" height={240}>
              <LineChart data={points} margin={{ top: 10, right: 20, bottom: 0, left: 10 }}>
                <CartesianGrid stroke={CHART_COLORS.grid} vertical={false} />
                <XAxis
                  dataKey="id"
                  tickFormatter={id => dateOf(String(id)).slice(0, 5)}
                  stroke={CHART_COLORS.axis}
                  tick={{ fill: CHART_COLORS.tick, fontSize: 11 }}
                  tickLine={false}
                  minTickGap={16}
                />
                <YAxis
                  domain={[0.5, 5.5]}
                  ticks={[1, 2, 3, 4, 5]}
                  tickFormatter={score => MOOD_LABELS[Number(score)]}
                  width={92}
                  stroke={CHART_COLORS.axis}
                  tick={{ fill: CHART_COLORS.tick, fontSize: 11 }}
                  tickLine={false}
                />
                <Tooltip
                  cursor={{ stroke: CHART_COLORS.axis }}
                  content={({ active, payload }) => {
                    const item = payload?.[0]?.payload as MoodEntry | undefined;
                    return active && item ? (
                      <div className="psych-mood-tip">
                        <strong>{MOOD_LABELS[item.score]}</strong>
                        <span>{formatDateBR(item.registered_on)}</span>
                      </div>
                    ) : null;
                  }}
                />
                <Line
                  dataKey="score"
                  type="linear"
                  stroke="var(--primary)"
                  strokeWidth={2}
                  dot={{ r: 4, fill: "var(--primary)", stroke: "var(--surface)", strokeWidth: 2 }}
                  activeDot={{ r: 6 }}
                  isAnimationActive={false}
                />
              </LineChart>
            </ResponsiveContainer>
          </figure>
        )}

        <div className="suppliers-table-wrapper">
          <table className="suppliers-table">
            <thead>
              <tr>
                <th>Data</th>
                <th>Humor</th>
                <th>Observação</th>
                <th className="suppliers-actions-column">Ações</th>
              </tr>
            </thead>
            <tbody>
              {moods.map(item => (
                <tr key={item.id}>
                  <td>{formatDateBR(item.registered_on)}</td>
                  <td>{MOOD_LABELS[item.score]}</td>
                  <td className="psych-long-text">{item.note || "—"}</td>
                  <td>
                    <RowActions
                      name={`o registro de ${formatDateBR(item.registered_on)}`}
                      busy={rows.busy}
                      onEdit={() => rows.open(item)}
                      onDelete={() => rows.remove(item.id, `Excluir o registro de humor de ${formatDateBR(item.registered_on)}?`)}
                    />
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </ClinicalSection>

      {rows.editing && (
        <ClinicalForm
          title={current ? "Editar registro de humor" : "Registrar humor"}
          fields={fields}
          initial={{
            registered_on: current?.registered_on ?? todayISO(),
            score: String(current?.score ?? 3),
            note: current?.note ?? ""
          }}
          onSave={async values => {
            if (values.registered_on > todayISO()) throw new Error("A data do registro não pode ser no futuro.");
            await rows.save({ ...values, score: Number(values.score) });
          }}
          onClose={rows.close}
        />
      )}
    </>
  );
}

export default MoodTab;
