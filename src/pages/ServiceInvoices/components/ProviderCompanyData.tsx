import { useEffect, useState } from "react";
import { Link } from "react-router-dom";

import PartyField from "./PartyField";

import { getCertificateInfo } from "../../../services/certificateService";
import type { Company } from "../../../types/company";
import { SIMPLES_TAX_MODE_LABELS, SPECIAL_TAX_REGIME_LABELS, TAX_REGIME_LABELS } from "../../../types/company";
import { formatCityState } from "../../../utils/address";
import { formatDocument } from "../../../utils/document";
import { providerMissing } from "../../../utils/nfseCalc";
import { SIMPLES_STATUS_LABELS, simplesStatus } from "../../../utils/nfseRules";

type ProviderCompanyDataProps = {
  company: Company;
  /** Antes de sair para o cadastro da empresa (fecha a janela) */
  onLeave: () => void;
};

/** Dados da empresa que vão na NFS-e como prestador, e o que ainda falta neles. */
function ProviderCompanyData({ company, onLeave }: ProviderCompanyDataProps) {
  // undefined = conferindo; null = não tem; "?" = não deu para conferir
  const [certificate, setCertificate] = useState<string | null | undefined>(undefined);

  useEffect(() => {
    let current = true;

    getCertificateInfo(company.id)
      .then(info => {
        if (!current) return;
        const until = info ? new Date(info.valid_until) : null;
        setCertificate(until
          ? `${until.getTime() < Date.now() ? "Venceu em" : "Válido até"} ${until.toLocaleDateString("pt-BR")}`
          : null);
      })
      .catch(() => {
        if (current) setCertificate("?");
      });

    return () => {
      current = false;
    };
  }, [company.id]);

  const missing = [
    ...providerMissing(company),
    ...(certificate === null ? ["certificado digital A1"] : []),
    ...(certificate?.startsWith("Venceu") ? ["certificado digital A1 válido (o atual venceu)"] : [])
  ];
  const sendsIm = company.nfse_send_im !== false;
  const status = simplesStatus(company);

  return (
    <>
      <div className="nfse-party">
        <PartyField label="Razão social / nome" value={company.name} />
        <PartyField label="CPF / CNPJ" value={formatDocument(company.document)} missing={!company.document} />
        <PartyField
          label="Inscrição municipal"
          value={sendsIm ? company.municipal_registration : "Não vai na nota"}
          missing={sendsIm && !company.municipal_registration}
        />
        <PartyField label="Enquadramento" value={company.tax_regime ? TAX_REGIME_LABELS[company.tax_regime] : ""} />
        <PartyField label="Situação no Simples Nacional" value={status ? SIMPLES_STATUS_LABELS[status] : ""} missing={!status} />
        {company.tax_regime === "simples" && (
          <PartyField
            label="Apuração do Simples"
            value={company.simples_tax_mode ? SIMPLES_TAX_MODE_LABELS[company.simples_tax_mode] : ""}
            missing={!company.simples_tax_mode}
          />
        )}
        <PartyField
          label="Regime especial"
          value={company.special_tax_regime ? SPECIAL_TAX_REGIME_LABELS[company.special_tax_regime] : "Nenhum"}
        />
        <PartyField label="CNAE principal" value={company.cnae} />
        <PartyField
          label="Endereço"
          value={[company.street, company.address_number, company.neighborhood].filter(Boolean).join(", ")}
          missing={!company.street}
        />
        <PartyField
          label="Cidade (código IBGE)"
          value={`${formatCityState(company.city, company.state)}${company.city_code ? ` · ${company.city_code}` : ""}`}
          missing={!company.city_code}
        />
        <PartyField label="E-mail" value={company.email} />
        <PartyField
          label="Certificado digital A1"
          value={certificate === undefined ? "Conferindo..." : certificate === "?" ? "Não foi possível conferir" : certificate}
          missing={certificate === null}
        />
      </div>

      {missing.length > 0 ? (
        <ul className="nfse-warnings">
          <li>
            Para emitir, complete no cadastro da empresa: <strong>{missing.join(", ")}</strong>.{" "}
            <Link to={`/configuracoes/empresas/${company.id}`} onClick={onLeave}>Abrir o cadastro da empresa</Link>
          </li>
        </ul>
      ) : (
        <small className="arc-hint">A nota sai no nome da empresa. Estes dados vêm do cadastro dela.</small>
      )}
    </>
  );
}

export default ProviderCompanyData;
