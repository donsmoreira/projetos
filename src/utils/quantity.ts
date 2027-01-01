/** 1250.5 → "1.250,5" (até 3 casas) */
export function formatQuantity(value: number): string {
  return value.toLocaleString("pt-BR", { maximumFractionDigits: 3 });
}

/** "1.250,5" ou "1250.5" → 1250.5 · vazio ou inválido → 0 */
export function parseQuantity(text: string): number {
  const clean = text.trim();
  const value = Number(clean.includes(",") ? clean.replace(/\./g, "").replace(",", ".") : clean);

  return Number.isFinite(value) ? Math.round(value * 1000) / 1000 : 0;
}

/** Total do item em centavos. Conta em milésimos inteiros, igual ao arredondamento do banco. */
export function lineCents(unitCents: number, quantity: number): number {
  return Math.round((unitCents * Math.round(quantity * 1000)) / 1000);
}
