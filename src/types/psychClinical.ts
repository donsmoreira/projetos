/** Registros sigilosos da 2ª etapa: só o psicólogo responsável lê e escreve (o banco barra os outros). */

export type AssessmentKind = "entrevista" | "anamnese" | "escala" | "teste" | "observacao" | "outro";
export type GoalStatus = "andamento" | "pausado" | "alcancado";
export type TaskStatus = "combinada" | "feita" | "parcial" | "nao_feita";

export const ASSESSMENT_KIND_LABELS: Record<AssessmentKind, string> = {
  entrevista: "Entrevista",
  anamnese: "Anamnese",
  escala: "Escala ou questionário",
  teste: "Teste psicológico",
  observacao: "Observação",
  outro: "Outro"
};

export const GOAL_STATUS_LABELS: Record<GoalStatus, string> = {
  andamento: "Em andamento",
  pausado: "Pausado",
  alcancado: "Alcançado"
};

export const TASK_STATUS_LABELS: Record<TaskStatus, string> = {
  combinada: "Combinada",
  feita: "Feita",
  parcial: "Feita em parte",
  nao_feita: "Não feita"
};

/** Do pior (1) para o melhor (5) */
export const MOOD_LABELS: Record<number, string> = {
  1: "Muito ruim",
  2: "Ruim",
  3: "Regular",
  4: "Bom",
  5: "Muito bom"
};

export interface Assessment {
  id: string;
  assessed_on: string;
  kind: AssessmentKind;
  title: string;
  result: string | null;
  conclusion: string | null;
}

export interface TherapyGoal {
  id: string;
  title: string;
  strategy: string | null;
  status: GoalStatus;
  /** 0 a 100 */
  progress: number;
  started_on: string;
  review_on: string | null;
  notes: string | null;
}

export interface TherapyTask {
  id: string;
  goal_id: string | null;
  description: string;
  given_on: string;
  due_on: string | null;
  status: TaskStatus;
  outcome: string | null;
}

export interface MoodEntry {
  id: string;
  registered_on: string;
  score: number;
  note: string | null;
}

export interface ClinicalData {
  assessments: Assessment[];
  goals: TherapyGoal[];
  tasks: TherapyTask[];
  moods: MoodEntry[];
}

export type ClinicalTable = "psych_assessments" | "psych_goals" | "psych_tasks" | "psych_moods";
