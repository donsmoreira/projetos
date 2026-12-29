import { supabase } from "./supabase";
import { translateCompanyError } from "./companyService";

import type {
  Assessment,
  ClinicalData,
  ClinicalTable,
  MoodEntry,
  TherapyGoal,
  TherapyTask
} from "../types/psychClinical";

const PAGE = 1000;

function check(error: { message: string } | null) {
  if (error) throw new Error(translateCompanyError(error.message));
}

/** Registros do paciente, do mais novo para o mais antigo (o banco devolve no máximo 1000 por vez) */
async function listRows<T>(table: ClinicalTable, patientId: string, dateColumn: string): Promise<T[]> {
  const rows: T[] = [];

  for (let from = 0; ; from += PAGE) {
    const { data, error } = await supabase
      .from(table)
      .select("*")
      .eq("patient_id", patientId)
      .order(dateColumn, { ascending: false })
      .order("created_at", { ascending: false })
      .order("id")
      .range(from, from + PAGE - 1);

    check(error);

    const page = (data ?? []) as T[];
    rows.push(...page);

    if (page.length < PAGE) return rows;
  }
}

export async function getClinicalData(patientId: string): Promise<ClinicalData> {
  const [assessments, goals, tasks, moods] = await Promise.all([
    listRows<Assessment>("psych_assessments", patientId, "assessed_on"),
    listRows<TherapyGoal>("psych_goals", patientId, "started_on"),
    listRows<TherapyTask>("psych_tasks", patientId, "given_on"),
    listRows<MoodEntry>("psych_moods", patientId, "registered_on")
  ]);

  return { assessments, goals, tasks, moods };
}

/** Texto vazio vai como nulo; id nulo = registro novo */
export async function saveClinicalRow(
  table: ClinicalTable,
  patientId: string,
  id: string | null,
  values: Record<string, string | number | null>
): Promise<void> {
  const row = Object.fromEntries(
    Object.entries(values).map(([key, value]) => [key, typeof value === "string" ? value.trim() || null : value])
  );

  const { data, error } = id
    ? await supabase.from(table).update(row).eq("id", id).select("id")
    : await supabase.from(table).insert({ ...row, patient_id: patientId }).select("id");

  check(error);
  if (!data?.length) throw new Error("Registro não encontrado, ou o paciente não é mais seu. Atualize a página.");
}

export async function deleteClinicalRow(table: ClinicalTable, id: string): Promise<void> {
  const { data, error } = await supabase.from(table).delete().eq("id", id).select("id");

  check(error);
  if (!data?.length) throw new Error("Registro não encontrado, ou o paciente não é mais seu. Atualize a página.");
}
