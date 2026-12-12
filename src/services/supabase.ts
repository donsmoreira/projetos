import { createClient } from "@supabase/supabase-js";

const supabaseUrl = import.meta.env.VITE_SUPABASE_URL;
const supabasePublishableKey =
  import.meta.env.VITE_SUPABASE_PUBLISHABLE_KEY;

if (!supabaseUrl || !supabasePublishableKey) {
  throw new Error(
    "As variáveis de ambiente do Supabase não foram configuradas."
  );
}

// Se o servidor não responder, desiste e avisa (em vez de "Carregando..." para sempre).
// As funções do servidor (Google, Open Finance, certificado) podem demorar mais.
const TIMEOUT_MS = 30_000;
const FUNCTIONS_TIMEOUT_MS = 90_000;

function fetchWithTimeout(input: RequestInfo | URL, init?: RequestInit): Promise<Response> {
  const url = typeof input === "string" ? input : input instanceof URL ? input.href : input.url;
  const limit = url.includes("/functions/v1/") ? FUNCTIONS_TIMEOUT_MS : TIMEOUT_MS;
  const controller = new AbortController();
  const timer = window.setTimeout(() => controller.abort(), limit);

  // Respeita um cancelamento que já venha de quem chamou
  init?.signal?.addEventListener("abort", () => controller.abort(), { once: true });

  return fetch(input, { ...init, signal: controller.signal })
    .catch(error => {
      if (controller.signal.aborted && !init?.signal?.aborted) {
        throw new Error("O servidor não respondeu a tempo. Confira a internet e tente de novo em alguns instantes.");
      }
      throw error;
    })
    .finally(() => window.clearTimeout(timer));
}

export const supabase = createClient(
  supabaseUrl,
  supabasePublishableKey,
  { global: { fetch: fetchWithTimeout } }
);
