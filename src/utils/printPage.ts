import type { Company } from "../types/company";

import { formatDocument } from "./document";
import { BRAND_FONTS } from "./printBrand";

/** Papel da impressão: bobina de 80 mm ou folha A4 */
export type PrintFormat = "80mm" | "a4";

const FRAME_ID = "impressao";

export function escapeHtml(text: string) {
  return text
    .replace(/&/g, "&amp;")
    .replace(/</g, "&lt;")
    .replace(/>/g, "&gt;")
    .replace(/"/g, "&quot;");
}

export function printLine(label: string, value: string, className = "") {
  return `<div class="line ${className}"><span>${escapeHtml(label)}</span><span>${escapeHtml(value)}</span></div>`;
}

/** Nome, documento, endereço e telefone da empresa, para o topo do papel. */
export function companyHeader(company: Company) {
  const street = [company.street, company.address_number, company.neighborhood].filter(Boolean).join(", ");
  const city = [company.city, company.state].filter(Boolean).join(" - ");
  const tradeName = company.trade_name?.trim();

  return [
    `<h1>${escapeHtml(tradeName || company.name)}</h1>`,
    ...[
      tradeName && tradeName !== company.name ? company.name : "",
      company.document ? `${company.document.length === 11 ? "CPF" : "CNPJ"}: ${formatDocument(company.document)}` : "",
      street,
      city,
      company.phone ? `Tel.: ${company.phone}` : ""
    ].filter(Boolean).map(text => `<p>${escapeHtml(text)}</p>`)
  ].join("");
}

/** Estilo da bobina de 80 mm (72 mm de área impressa) */
export const ROLL_STYLE = `
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { width: 80mm; padding: 4mm; background: #fff; color: #000; font: 12px/1.35 Arial, Helvetica, sans-serif; }
  header, footer { text-align: center; }
  h1 { font-size: 15px; }
  h2 { font-size: 13px; }
  section { margin-top: 2.5mm; padding-top: 2.5mm; border-top: 1px dashed #000; }
  p, .line span:first-child { overflow-wrap: anywhere; }
  .line { display: flex; justify-content: space-between; gap: 3mm; }
  .line span:last-child { white-space: nowrap; }
  .item + .item { margin-top: 1.5mm; }
  .sub { padding-left: 3mm; font-size: 11px; }
  .total { font-size: 15px; font-weight: 700; }
`;

/** Estilo da folha A4 */
export const A4_STYLE = `
  @page { size: A4; margin: 12mm; }
  * { margin: 0; padding: 0; box-sizing: border-box; }
  body { background: #fff; color: #000; font: 11px/1.4 Arial, Helvetica, sans-serif; }
  header { text-align: center; }
  h1 { font-size: 18px; }
  h2 { margin-bottom: 1.5mm; font-size: 13px; }
  h3 { margin: 3mm 0 1mm; font-size: 12px; }
  section { margin-top: 4mm; padding-top: 3mm; border-top: 1px solid #000; }
  h2, h3 { break-after: avoid; }
  .columns { display: grid; grid-template-columns: 1fr 1fr; gap: 0 10mm; }
  .line { display: flex; justify-content: space-between; gap: 5mm; padding: 0.6mm 0; }
  .line span:last-child { white-space: nowrap; }
  .total { font-weight: 700; border-top: 1px solid #999; }
  table { width: 100%; border-collapse: collapse; }
  th, td { padding: 1.2mm 1.5mm; border-bottom: 1px solid #ccc; text-align: left; vertical-align: top; overflow-wrap: anywhere; }
  th { border-bottom-color: #000; }
  th, td.fixed, .value { white-space: nowrap; }
  .value { text-align: right; }
  tr { break-inside: avoid; }
`;

/** Abre a janela de impressão do navegador com o documento, sem sair da tela. */
export function printHtml(html: string, title: string, format: PrintFormat) {
  document.getElementById(FRAME_ID)?.remove();

  const frame = document.createElement("iframe");
  frame.id = FRAME_ID;
  frame.title = title;
  frame.style.cssText =
    `position:fixed;left:-9999px;top:0;width:${format === "a4" ? "210mm" : "80mm"};height:200mm;border:0`;
  frame.setAttribute("aria-hidden", "true");

  frame.onload = async () => {
    const page = frame.contentDocument;

    if (!page || !frame.contentWindow) {
      return;
    }

    if (format === "80mm") {
      // Papel do tamanho do conteúdo: a bobina não sai com sobra em branco.
      // Nunca mais baixo que largo, para a impressora não virar a folha.
      const height = Math.ceil((page.body.getBoundingClientRect().height * 25.4) / 96) + 2;
      const style = page.createElement("style");
      style.textContent = `@page { size: 80mm ${Math.max(height, 90)}mm; margin: 0; }`;
      page.head.append(style);
    }

    // Espera a fonte da logo do rodapé. Sem internet, imprime do mesmo jeito com outra fonte.
    if (page.querySelector(".arc-footer")) {
      await Promise.race([
        Promise.all(BRAND_FONTS.map(font => page.fonts.load(font))).catch(() => undefined),
        new Promise(resolve => window.setTimeout(resolve, 2500))
      ]);
    }

    // Outra impressão foi aberta enquanto esta esperava
    if (!frame.contentWindow) {
      return;
    }

    frame.contentWindow.focus();
    frame.contentWindow.print();
  };

  frame.srcdoc = html;
  document.body.append(frame);
}
