import { CreditCard } from "lucide-react";

import SearchSelect from "../../../components/SearchSelect/SearchSelect";
import { CARD_BRANDS } from "../../../constants/cardBrands";
import { CARD_BRAND_LOGOS } from "../../../constants/cardBrandLogos";

const BRAND_OPTIONS = CARD_BRANDS.map(brand => ({
  value: brand,
  label: brand,
  icon: CARD_BRAND_LOGOS[brand]
    ? <img className="pos-brand" src={CARD_BRAND_LOGOS[brand]} alt="" />
    : <span className="pos-brand"><CreditCard size={18} /></span>
}));

type BrandSelectProps = {
  value: string;
  onChange: (brand: string) => void;
};

/** Lista de bandeiras: a mesma na venda e no cadastro da maquininha. */
function BrandSelect({ value, onChange }: BrandSelectProps) {
  return (
    <SearchSelect
      label="Bandeira"
      value={value}
      options={BRAND_OPTIONS}
      onChange={onChange}
      placeholder="Selecione a bandeira"
      emptyText="Nenhuma bandeira encontrada."
    />
  );
}

export default BrandSelect;
