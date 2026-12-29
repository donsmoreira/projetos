/**
 * Rodapé da marca nas folhas A4: linha azul e a logo do menu, pequena, no canto direito.
 * Repete em todas as páginas. O conteúdo vai dentro de uma tabela cujo rodapé vazio, também
 * repetido, guarda o lugar da logo: assim ela nunca fica em cima dos dados.
 */

/** Fontes da logo (as mesmas da tela) */
export const BRAND_FONTS = ["400 12px Michroma", "400 12px Inter"];

export const BRAND_HEAD =
  `<link rel="stylesheet" href="https://fonts.googleapis.com/css2?family=Inter&family=Michroma&display=swap">`;

export const BRAND_STYLE = `
  @page { margin-bottom: 7mm; }
  .sheet { margin: 0; table-layout: fixed; }
  .sheet > tbody > tr { break-inside: auto; }
  .sheet > tbody > tr > td, .sheet > tfoot > tr > td { padding: 0; border: 0; font: inherit; overflow-wrap: normal; }
  .sheet > tfoot { display: table-footer-group; }
  .sheet > tfoot > tr > td { height: 11mm; }
  .arc-footer { position: fixed; right: 0; bottom: 0; left: 0; display: flex; justify-content: flex-end; align-items: center; gap: 1.1mm; padding-top: 1.2mm; border-top: 0.35mm solid #3590ff; }
  .arc-footer svg { width: 4.4mm; height: 4.4mm; }
  .arc-footer p { color: #4a5b78; font: 4.8px/1.2 Inter, Arial, sans-serif; }
  .arc-footer .arc-name { margin-bottom: 0.4mm; color: #142038; font: 4.4px/1.2 Michroma, Arial, sans-serif; letter-spacing: 0.05em; text-transform: uppercase; white-space: nowrap; }
  .arc-footer b { color: #1769e0; font: 4.4px Michroma, Arial, sans-serif; letter-spacing: 0.1em; }
`;

// O mesmo desenho do componente ArcMark
const BRAND_FOOTER = `<div class="arc-footer">
<svg viewBox="0 0 64 64" fill="none" aria-hidden="true">
<defs><linearGradient id="arc-print" x1="32" y1="4" x2="32" y2="60" gradientUnits="userSpaceOnUse"><stop offset="0" stop-color="#4fc3ff"/><stop offset="1" stop-color="#1a5cff"/></linearGradient></defs>
<g stroke="url(#arc-print)" stroke-width="3.2" stroke-linecap="round" stroke-linejoin="round">
<circle cx="32" cy="10" r="5"/><path d="M32 15v41"/>
<circle cx="15" cy="18" r="3.6"/><path d="M15 21.6v7.4l-9 9"/><path d="M24 30v6l-11 11"/>
<circle cx="49" cy="18" r="3.6"/><path d="M49 21.6v7.4l9 9"/><path d="M40 30v6l11 11"/>
</g></svg>
<div><p class="arc-name">Razão Finance</p><p><b>ARC</b> · Gestão financeira</p></div>
</div>`;

/** Conteúdo da folha com o rodapé da marca */
export function withBrand(content: string) {
  return `<table class="sheet"><tfoot><tr><td></td></tr></tfoot><tbody><tr><td>
${content}
</td></tr></tbody></table>
${BRAND_FOOTER}`;
}
