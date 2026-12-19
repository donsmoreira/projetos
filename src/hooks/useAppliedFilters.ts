import { useState } from "react";

/**
 * Filtros só valem depois de clicar em "Buscar".
 * A tela guarda o que está sendo digitado (rascunho) e usa o "applied" para filtrar.
 *
 * - apply(): aplica o rascunho atual
 * - applyValues(v): aplica um valor pronto (ex.: ao limpar os filtros); é sempre a mesma função
 * - pending: o rascunho mudou e ainda não foi buscado
 */
export function useAppliedFilters<T>(draft: T) {
  const [applied, setApplied] = useState<T>(draft);

  const pending = JSON.stringify(applied) !== JSON.stringify(draft);

  return {
    applied,
    apply: () => setApplied(draft),
    applyValues: setApplied,
    pending
  };
}
