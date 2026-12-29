// Função do Supabase (Edge Function) "nfse-emit": envia a NFS-e ao portal nacional.
//
// Este é o código de trabalho. Para publicar, usa-se o arquivo único gerado em
// supabase/functions/nfse-emit/index.ts (comando: npm run build:nfse-emit).
//
// Caminho de uma emissão:
//   1. confere quem pediu, a nota e o certificado (nada foi gasto ainda);
//   2. reserva o número da série no banco e guarda o XML assinado;
//   3. envia ao portal e grava a resposta (autorizada ou rejeitada).
// Sem resposta, a nota fica "processando". Ao continuar, a função pergunta ao
// portal se a nota existe antes de reenviar o MESMO XML: nunca nasce outra nota.

import { createClient } from "npm:@supabase/supabase-js@2";

import type { Client } from "../../src/types/client";
import type { ServiceProvider } from "../../src/types/collaborator";
import type { Company } from "../../src/types/company";
import type { ServiceInvoice } from "../../src/types/serviceInvoice";
import { emissionProblems } from "../../src/utils/nfseCalc";
import { buildDpsXml } from "../../src/utils/nfseXml";

import { openA1, signDps, throwawayA1 } from "./certificate";

const ALLOWED_ORIGINS = [
  "https://razao-finance-arc.vercel.app",
  "http://localhost:5173",
  "http://localhost:4173"
];

// Por enquanto só o ambiente de teste do governo (sem valor fiscal).
// A produção (https://sefin.nfse.gov.br/v2) será ligada depois dos testes.
const PORTAL = "https://sefin.producaorestrita.nfse.gov.br/SefinNacional";

const UUID_RULE = /^[0-9a-f]{8}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{4}-[0-9a-f]{12}$/i;
// Até três chamadas numa emissão: precisa caber no tempo máximo da função (150 s)
const PORTAL_TIMEOUT = 35_000;

class Refusal extends Error {
  constructor(message: string, public status = 400) {
    super(message);
  }
}

type PortalReply = { status: number; body: Record<string, unknown> | null };
type Outcome = {
  result: "autorizada" | "rejeitada" | "pendente";
  reason?: string;
  accessKey?: string;
  nfseNumber?: string;
  nfseXml?: string;
  alerts?: unknown;
  releaseNumber?: boolean;
};

const digits = (value: string | null | undefined) => (value ?? "").replace(/\D/g, "");
const errorText = (error: unknown) => (error instanceof Error ? error.message : String(error));

function corsHeaders(origin: string | null) {
  return {
    "Access-Control-Allow-Origin": origin && ALLOWED_ORIGINS.includes(origin) ? origin : ALLOWED_ORIGINS[0],
    "Access-Control-Allow-Headers": "authorization, x-client-info, apikey, content-type",
    "Access-Control-Allow-Methods": "POST, OPTIONS",
    Vary: "Origin"
  };
}

/** Primeira chave de uma lista do Supabase (JSON {"default": "..."} ou texto puro) */
function firstKey(name: string): string {
  const raw = Deno.env.get(name) ?? "";

  try {
    const parsed = JSON.parse(raw) as Record<string, string>;
    return parsed.default ?? Object.values(parsed)[0] ?? "";
  } catch {
    return raw;
  }
}

const fromBase64 = (text: string) => Uint8Array.from(atob(text), char => char.charCodeAt(0));

function toBase64(bytes: Uint8Array) {
  let binary = "";
  for (const byte of bytes) binary += String.fromCharCode(byte);
  return btoa(binary);
}

async function pipe(bytes: Uint8Array, stream: CompressionStream | DecompressionStream) {
  return new Uint8Array(await new Response(new Blob([bytes]).stream().pipeThrough(stream)).arrayBuffer());
}

const gzipBase64 = async (text: string) => toBase64(await pipe(new TextEncoder().encode(text), new CompressionStream("gzip")));
const gunzipBase64 = async (text: string) => new TextDecoder().decode(await pipe(fromBase64(text), new DecompressionStream("gzip")));

/** Mesma chave da função "nfse-certificate", que guardou o certificado */
async function decryptor(serviceKey: string) {
  const secret = Deno.env.get("NFSE_CERT_KEY") || serviceKey;
  const hash = await crypto.subtle.digest("SHA-256", new TextEncoder().encode(`${secret}|nfse-certificate|v1`));
  const key = await crypto.subtle.importKey("raw", hash, "AES-GCM", false, ["decrypt"]);

  return async (text: string) => {
    const [version, iv, data] = text.split(":");
    if (version !== "v1") throw new Error("Formato do certificado guardado desconhecido.");
    return new TextDecoder().decode(
      await crypto.subtle.decrypt({ name: "AES-GCM", iv: fromBase64(iv) }, key, fromBase64(data))
    );
  };
}

/** Conexão com o portal: apresenta o certificado e usa HTTP/1.1 (o portal recusa HTTP/2) */
function portalClient(cert: { certChainPem: string; keyPem: string }) {
  const http = Deno.createHttpClient({ cert: cert.certChainPem, key: cert.keyPem, http1: true, http2: false });

  return async (method: "GET" | "POST", path: string, body?: unknown): Promise<PortalReply> => {
    const response = await fetch(`${PORTAL}${path}`, {
      method,
      client: http,
      redirect: "manual",
      headers: { Accept: "application/json", ...(body ? { "Content-Type": "application/json" } : {}) },
      body: body ? JSON.stringify(body) : undefined,
      signal: AbortSignal.timeout(PORTAL_TIMEOUT)
    } as RequestInit);
    const text = await response.text();

    try {
      return { status: response.status, body: JSON.parse(text) };
    } catch {
      return { status: response.status, body: null };
    }
  };
}

type Portal = ReturnType<typeof portalClient>;

/** Mensagens de erro do portal: vêm em "erros" (lista) ou "erro" (uma ou lista) */
function portalErrors(body: PortalReply["body"]) {
  const raw = body?.erros ?? body?.Erros ?? body?.erro ?? body?.Erro;
  const list = (Array.isArray(raw) ? raw : raw ? [raw] : []) as Record<string, string>[];

  return list
    .map(item => ({
      code: item.codigo ?? item.Codigo ?? "",
      text: [item.descricao ?? item.Descricao, item.complemento ?? item.Complemento].filter(Boolean).join(" ")
    }))
    .filter(item => item.code || item.text);
}

const describe = (errors: { code: string; text: string }[]) =>
  errors.map(item => [item.code, item.text].filter(Boolean).join(": ")).join("\n");

async function authorized(accessKey: string, nfseGzip: unknown, alerts?: unknown): Promise<Outcome> {
  // A nota já existe: um XML que não abre não pode virar "falha"
  const nfseXml = await gunzipBase64(String(nfseGzip ?? "")).catch(() => "");

  return {
    result: "autorizada",
    accessKey,
    nfseXml: nfseXml || undefined,
    nfseNumber: /<(?:\w+:)?nNFSe>(\d+)</.exec(nfseXml)?.[1],
    alerts
  };
}

const signatureOf = (xml: string) =>
  [...xml.matchAll(/<(?:\w+:)?SignatureValue[^>]*>([^<]+)</g)].map(match => match[1].replace(/\s/g, ""));

/** O portal já tem esta DPS? null = não tem (pode enviar) */
async function lookup(portal: Portal, dpsId: string, dpsXml: string): Promise<Outcome | null> {
  const found = await portal("GET", `/dps/${dpsId}`);

  if (found.status === 404) return null;

  const accessKey = String(found.body?.chaveAcesso ?? "");

  if (found.status !== 200 || !accessKey) {
    return { result: "pendente", reason: `O portal não respondeu à consulta da nota (código ${found.status}).` };
  }

  const nfse = await portal("GET", `/nfse/${accessKey}`);

  if (nfse.status !== 200 || !nfse.body?.nfseXmlGZipB64) {
    return { result: "pendente", reason: `A nota existe no portal, mas não deu para baixar agora (código ${nfse.status}).` };
  }

  const outcome = await authorized(accessKey, nfse.body.nfseXmlGZipB64);

  // Confere se é mesmo esta nota, e não outra que já tinha usado o número
  if (!outcome.nfseXml || !signatureOf(outcome.nfseXml).includes(signatureOf(dpsXml)[0])) {
    return {
      result: "rejeitada",
      releaseNumber: true,
      reason: "Este número da série já foi usado em outra nota no portal. Confira o próximo número no cadastro do prestador e emita de novo."
    };
  }

  return outcome;
}

/** Envia o XML assinado. Só dá "rejeitada" quando é certo que a nota não nasceu. */
async function send(portal: Portal, dpsId: string, dpsXml: string): Promise<Outcome> {
  const reply = await portal("POST", "/nfse", { dpsXmlGZipB64: await gzipBase64(dpsXml) });
  const accessKey = String(reply.body?.chaveAcesso ?? "");

  if (reply.status >= 200 && reply.status < 300 && accessKey) {
    return authorized(accessKey, reply.body?.nfseXmlGZipB64, reply.body?.alertas);
  }

  const errors = portalErrors(reply.body);

  // E0014: já existe nota com este número. Pode ser esta mesma, de um envio sem resposta.
  if (errors.some(item => item.code === "E0014")) {
    return await lookup(portal, dpsId, dpsXml) ?? { result: "rejeitada", releaseNumber: true, reason: describe(errors) };
  }

  if (reply.status >= 400 && reply.status < 500 && reply.status !== 408 && reply.status !== 429) {
    return {
      result: "rejeitada",
      reason: describe(errors) || (reply.status === 401 || reply.status === 403 || reply.status === 495 || reply.status === 496
        ? `O portal não aceitou o certificado digital da empresa (código ${reply.status}).`
        : `O portal recusou o envio (código ${reply.status}).`)
    };
  }

  return { result: "pendente", reason: describe(errors) || `O portal está instável (código ${reply.status}).` };
}

Deno.serve(async (request: Request) => {
  const cors = corsHeaders(request.headers.get("Origin"));
  const reply = (body: unknown, status = 200) =>
    new Response(JSON.stringify(body), { status, headers: { ...cors, "Content-Type": "application/json" } });

  if (request.method === "OPTIONS") {
    return new Response(null, { status: 204, headers: cors });
  }

  try {
    if (request.method !== "POST") {
      throw new Refusal("Método não permitido.", 405);
    }

    const url = Deno.env.get("SUPABASE_URL")!;
    const anonKey = firstKey("SUPABASE_PUBLISHABLE_KEYS") || Deno.env.get("SUPABASE_ANON_KEY");
    const serviceKey = firstKey("SUPABASE_SECRET_KEYS") || Deno.env.get("SUPABASE_SERVICE_ROLE_KEY");

    if (!url || !anonKey || !serviceKey) {
      throw new Error("Chaves do Supabase não encontradas na função.");
    }

    const asCaller = createClient(url, anonKey, {
      global: { headers: { Authorization: request.headers.get("Authorization") ?? "" } },
      auth: { persistSession: false }
    });
    const { data: callerData, error: callerError } = await asCaller.auth.getUser();

    if (callerError || !callerData.user) {
      throw new Refusal("Faça login de novo.", 401);
    }

    const userId = callerData.user.id;
    const body = await request.json().catch(() => ({})) as Record<string, unknown>;

    // Só confere se o servidor consegue conversar com o portal usando certificado
    if (body.action === "testar-conexao") {
      try {
        const answer = await portalClient(await throwawayA1())("GET", `/dps/DPS${"0".repeat(42)}`);
        return reply({ ok: true, status: answer.status, erros: describe(portalErrors(answer.body)) });
      } catch (error) {
        return reply({ ok: false, detalhe: errorText(error) });
      }
    }

    if (body.action !== "emitir") {
      throw new Refusal("Ação desconhecida.");
    }

    const invoiceId = String(body.invoiceId ?? "");

    if (!UUID_RULE.test(invoiceId)) {
      throw new Refusal("Nota inválida.");
    }

    // ---------- 1) Conferências: até aqui nada é gasto ----------
    const { data, error } = await asCaller.rpc("service_invoice_emission_data", { p_invoice_id: invoiceId });

    if (error) throw new Refusal(error.message);

    const { invoice, company, client, provider } = data as {
      invoice: ServiceInvoice & { updated_at: string };
      company: Company & { id: string };
      client: Client;
      provider: ServiceProvider | null;
    };
    const resuming = invoice.status === "processando";
    const environment = resuming ? invoice.environment : provider?.nfse_environment;

    if (environment === "producao") {
      throw new Refusal("A emissão em produção ainda não está ligada. Use o ambiente de homologação no cadastro do prestador.");
    }

    if (!resuming) {
      const problems = emissionProblems({ ...invoice, series: provider?.nfse_series ?? null }, company, client);
      if (problems.length > 0) throw new Refusal(`Antes de emitir, complete:\n• ${problems.join("\n• ")}`);
    }

    const admin = createClient(url, serviceKey, { auth: { persistSession: false } });
    const { data: stored, error: storedError } = await admin
      .from("company_certificates")
      .select("encrypted_pfx, encrypted_password")
      .eq("company_id", company.id)
      .maybeSingle();

    if (storedError) throw new Error(storedError.message);
    if (!stored) throw new Refusal("Importe o certificado digital A1 no cadastro da empresa antes de emitir.");

    const decrypt = await decryptor(serviceKey);
    const a1 = await (async () => openA1(await decrypt(stored.encrypted_pfx), await decrypt(stored.encrypted_password)))()
      .catch(cause => {
        console.error(cause);
        throw new Refusal("Não foi possível abrir o certificado guardado. Importe o certificado de novo no cadastro da empresa.");
      });

    if (a1.validUntil.getTime() < Date.now()) {
      throw new Refusal(`O certificado digital venceu em ${a1.validUntil.toLocaleDateString("pt-BR", { timeZone: "America/Sao_Paulo" })}. Importe o novo.`);
    }

    const companyDocument = digits(company.document);
    const sameHolder = companyDocument.length === 14 && a1.document.length === 14
      ? companyDocument.slice(0, 8) === a1.document.slice(0, 8)
      : companyDocument === a1.document;

    if (a1.document && !sameHolder) {
      throw new Refusal("O certificado digital é de outro CPF/CNPJ. Importe o certificado desta empresa.");
    }

    const buildSigned = async (series: string, number: number) => {
      const xml = buildDpsXml({
        invoice,
        company,
        client,
        provider: { ...provider!, nfse_series: series, nfse_next_number: number, nfse_environment: "homologacao" }
        // 30 s para trás: o portal recusa nota "do futuro" se o relógio dele estiver atrasado
      }, new Date(Date.now() - 30_000));
      return { id: /Id="(DPS\d{42})"/.exec(xml)?.[1] ?? "", xml: await signDps(xml, a1) };
    };

    // Ensaio: se a assinatura ou a conexão não funcionarem, falha antes de reservar o número
    if (!resuming) await buildSigned(provider!.nfse_series!, 1);
    const portal = portalClient(a1);

    // ---------- 2) Reserva o número e guarda o XML antes de enviar ----------
    const { data: started, error: startError } = await admin.rpc("service_invoice_start_emission", {
      p_invoice_id: invoiceId,
      p_user_id: userId,
      p_updated_at: invoice.updated_at
    });

    if (startError) throw new Refusal(startError.message);

    // ---------- 3) Envia ----------
    let outcome: Outcome;

    try {
      let dps = { id: String(started.dps_id ?? ""), xml: String(started.dps_xml ?? "") };
      let known: Outcome | null = null;

      if (dps.xml) {
        // Já pode ter sido enviado: pergunta antes de reenviar
        known = await lookup(portal, dps.id, dps.xml);
      } else {
        dps = await buildSigned(started.series, Number(started.number));
        const { error: saveError } = await admin
          .from("service_invoice_emissions")
          .update({ dps_id: dps.id, dps_xml: dps.xml })
          .eq("invoice_id", invoiceId)
          .select("invoice_id")
          .single();
        // Sem o XML guardado não dá para conferir depois: melhor não enviar
        if (saveError) throw new Error(`o XML não foi guardado (${saveError.message})`);
      }

      outcome = known ?? await send(portal, dps.id, dps.xml);
    } catch (cause) {
      console.error(cause);
      outcome = { result: "pendente", reason: `Sem resposta do portal: ${errorText(cause)}` };
    }

    const { data: status, error: finishError } = await admin.rpc("service_invoice_finish_emission", {
      p_invoice_id: invoiceId,
      p_user_id: userId,
      p_result: outcome.result,
      p_reason: outcome.reason ?? null,
      p_access_key: outcome.accessKey ?? null,
      p_nfse_number: outcome.nfseNumber ?? null,
      p_nfse_xml: outcome.nfseXml ?? null,
      p_alerts: outcome.alerts ?? null,
      p_release_number: outcome.releaseNumber ?? false
    });

    // A nota segue "processando"; ao continuar, a consulta ao portal acerta o status
    if (finishError) throw new Error(finishError.message);

    return reply({
      status,
      reason: outcome.reason ?? null,
      nfseNumber: outcome.nfseNumber ?? null,
      accessKey: outcome.accessKey ?? null
    });
  } catch (error) {
    if (error instanceof Refusal) {
      return reply({ error: error.message }, error.status);
    }

    console.error(error);
    return reply({ error: "Erro inesperado na emissão. Atualize a tela e veja o status da nota antes de tentar de novo." }, 500);
  }
});
