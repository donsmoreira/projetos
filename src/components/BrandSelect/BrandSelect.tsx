import { CreditCard } from "lucide-react";

import SearchSelect from "../SearchSelect/SearchSelect";
import type { SearchSelectOption } from "../SearchSelect/SearchSelect";
import { CARD_BRANDS } from "../../constants/cardBrands";
import { CARD_BRAND_LOGOS } from "../../constants/cardBrandLogos";

import "./BrandSelect.css";

/** Símbolo da bandeira (as que não têm imagem usam um cartão). */
export function BrandIcon({ brand }: { brand: string }) {
  return CARD_BRAND_LOGOS[brand]
    ? <img className="card-brand" src={CARD_BRAND_LOGOS[brand]} alt="" />
    : <span className="card-brand"><CreditCard size={18} /></span>;
}

const BRAND_OPTIONS: SearchSelectOption[] = CARD_BRANDS.map(brand => ({
  value: brand,
  label: brand,
  icon: <BrandIcon brand={brand} />
}));

type BrandSelectProps = {
  value: string;
  onChange: (brand: string) => void;
  /** Nos filtros: primeira opção, sem escolher bandeira (ex.: "Todas as bandeiras") */
  allLabel?: string;
};

/** Lista de bandeiras: a mesma na venda, no cadastro da máquina e nos filtros. */
function BrandSelect({ value, onChange, allLabel }: BrandSelectProps) {
  return (
    <SearchSelect
      label="Bandeira"
      value={value}
      options={allLabel ? [{ value: "", label: allLabel }, ...BRAND_OPTIONS] : BRAND_OPTIONS}
      onChange={onChange}
      placeholder="Selecione a bandeira"
      emptyText="Nenhuma bandeira encontrada."
    />
  );
}

export default BrandSelect;
