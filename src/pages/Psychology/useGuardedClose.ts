import { useCallback, useRef } from "react";

import { appConfirm } from "../../components/Dialog/dialog";

/**
 * A janela fecha com Esc ou clicando fora: se há anotação escrita e não salva,
 * pergunta antes de fechar.
 */
export function useGuardedClose(close: () => void) {
  const dirty = useRef(false);
  const asking = useRef(false);

  const setDirty = useCallback((value: boolean) => {
    dirty.current = value;
  }, []);

  async function guardedClose() {
    if (asking.current) return;

    if (dirty.current) {
      asking.current = true;
      const discard = await appConfirm("A anotação ainda não foi salva. Fechar e perder o que foi escrito?", {
        title: "Anotação não salva",
        confirmLabel: "Fechar sem salvar",
        cancelLabel: "Continuar escrevendo",
        tone: "warning"
      });
      asking.current = false;

      if (!discard) return;
    }

    dirty.current = false;
    close();
  }

  return { setDirty, guardedClose: () => void guardedClose() };
}
