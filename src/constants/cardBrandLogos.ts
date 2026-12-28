import amex from "../assets/cards/amex.svg";
import cabal from "../assets/cards/cabal.svg";
import diners from "../assets/cards/diners.svg";
import discover from "../assets/cards/discover.svg";
import elo from "../assets/cards/elo.svg";
import hiper from "../assets/cards/hiper.svg";
import hipercard from "../assets/cards/hipercard.svg";
import jcb from "../assets/cards/jcb.svg";
import mastercard from "../assets/cards/mastercard.svg";
import unionpay from "../assets/cards/unionpay.svg";
import visa from "../assets/cards/visa.svg";

/** Símbolo de cada bandeira. Sem símbolo (Aura, Banescard, Sorocred): ícone comum de cartão. */
export const CARD_BRAND_LOGOS: Record<string, string | undefined> = {
  Visa: visa,
  Mastercard: mastercard,
  Elo: elo,
  "American Express": amex,
  Hipercard: hipercard,
  Hiper: hiper,
  "Diners Club": diners,
  Discover: discover,
  JCB: jcb,
  Cabal: cabal,
  UnionPay: unionpay
};
