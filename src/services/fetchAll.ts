import { translateCompanyError } from "./companyService";

const PAGE_SIZE = 1000;

type Page = PromiseLike<{ data: unknown; error: { message: string } | null }>;

/**
 * O Supabase devolve no máximo 1000 linhas por consulta, sem avisar que cortou.
 * Busca página por página até o fim (ou até "limit" linhas).
 * A consulta precisa terminar com .order("id") — ou outra coluna que não se
 * repete — e .range(from, to), para nenhuma linha se repetir ou faltar.
 */
export async function fetchAll<T>(
  getPage: (from: number, to: number) => Page,
  { limit = Infinity, translate = translateCompanyError }: {
    limit?: number;
    translate?: (message: string) => string;
  } = {}
): Promise<T[]> {
  const rows: T[] = [];

  while (rows.length < limit) {
    const { data, error } = await getPage(rows.length, Math.min(rows.length + PAGE_SIZE, limit) - 1);

    if (error) {
      throw new Error(translate(error.message));
    }

    const page = (data ?? []) as T[];
    rows.push(...page);

    if (page.length < PAGE_SIZE) {
      break;
    }
  }

  return rows;
}
