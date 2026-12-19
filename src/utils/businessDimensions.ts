import type {
  BusinessDimension,
  BusinessDimensionKind
} from "../types/businessDimension";

import { buildAccountTree, flattenAccountTree } from "./accountTree";

const INDENT = "\u00a0\u00a0\u00a0";

/** Opções de um cadastro para os filtros, em árvore (inativos também, por causa das contas antigas). */
export function dimensionOptions(
  dimensions: BusinessDimension[],
  kind: BusinessDimensionKind
): { id: string; name: string }[] {
  return flattenAccountTree(buildAccountTree(dimensions.filter(item => item.kind === kind)))
    .map(({ account: item, depth }) => ({
      id: item.id,
      name: `${INDENT.repeat(depth)}${item.name}${item.active ? "" : " (inativo)"}`
    }));
}
