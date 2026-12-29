const UNITS = [
  "", "um", "dois", "três", "quatro", "cinco", "seis", "sete", "oito", "nove", "dez",
  "onze", "doze", "treze", "quatorze", "quinze", "dezesseis", "dezessete", "dezoito", "dezenove"
];
const TENS = ["", "", "vinte", "trinta", "quarenta", "cinquenta", "sessenta", "setenta", "oitenta", "noventa"];
const HUNDREDS = [
  "", "cento", "duzentos", "trezentos", "quatrocentos", "quinhentos",
  "seiscentos", "setecentos", "oitocentos", "novecentos"
];

/** 0 a 999 */
function group(value: number): string {
  if (value === 100) return "cem";

  const rest = value % 100;
  const tens = rest < 20
    ? UNITS[rest]
    : [TENS[Math.floor(rest / 10)], UNITS[rest % 10]].filter(Boolean).join(" e ");

  return [HUNDREDS[Math.floor(value / 100)], tens].filter(Boolean).join(" e ");
}

function integerInWords(value: number): string {
  const millions = Math.floor(value / 1_000_000);
  const thousands = Math.floor(value / 1000) % 1000;
  const rest = value % 1000;

  const parts = [
    millions && `${group(millions)} ${millions === 1 ? "milhão" : "milhões"}`,
    thousands && (thousands === 1 ? "mil" : `${group(thousands)} mil`),
    rest && group(rest)
  ].filter(Boolean) as string[];

  if (parts.length < 2) return parts[0] ?? "";

  // "mil e cem", "mil e vinte", mas "mil duzentos e trinta"
  const last = rest || thousands;
  const joiner = last < 100 || last % 100 === 0 ? " e " : " ";
  return `${parts.slice(0, -1).join(" ")}${joiner}${parts[parts.length - 1]}`;
}

/** 1234.5 → "mil duzentos e trinta e quatro reais e cinquenta centavos" (até 999 milhões) */
export function amountInWords(amount: number): string {
  const cents = Math.round(amount * 100);
  const reais = Math.floor(cents / 100);
  const centavos = cents % 100;

  const parts = [
    reais && `${integerInWords(reais)}${reais % 1_000_000 === 0 ? " de" : ""} ${reais === 1 ? "real" : "reais"}`,
    centavos && `${group(centavos)} ${centavos === 1 ? "centavo" : "centavos"}`
  ].filter(Boolean);

  return parts.join(" e ") || "zero real";
}
