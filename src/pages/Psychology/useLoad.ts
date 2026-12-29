import { useCallback, useEffect, useRef, useState } from "react";

/**
 * Carrega os dados da tela e recarrega quando a função muda (use useCallback).
 * Resposta atrasada de uma busca antiga é ignorada.
 */
export function useLoad<T>(loader: () => Promise<T>) {
  const [data, setData] = useState<T | null>(null);
  const [loading, setLoading] = useState(true);
  const [error, setError] = useState("");
  const lastRun = useRef(0);

  const reload = useCallback(async () => {
    const run = ++lastRun.current;

    setLoading(true);
    setError("");

    try {
      const result = await loader();
      if (run === lastRun.current) setData(result);
    } catch (reason) {
      if (run === lastRun.current) {
        setError(reason instanceof Error ? reason.message : "Não foi possível carregar os dados.");
      }
    } finally {
      if (run === lastRun.current) setLoading(false);
    }
  }, [loader]);

  useEffect(() => {
    const timer = window.setTimeout(() => void reload(), 0);
    return () => window.clearTimeout(timer);
  }, [reload]);

  return { data, loading, error, reload };
}
