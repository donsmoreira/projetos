import { useRef, useState } from "react";

import type { AddressFields } from "../../../types/address";
import { cepDigits, formatCep, formatCityState, lookupCep } from "../../../utils/address";
import { locationFrom } from "../../../utils/nfseCalc";
import type { ServiceLocation } from "../../../utils/nfseCalc";

type Place = Partial<AddressFields> | null;

type ServiceLocationFieldProps = {
  value: ServiceLocation;
  company: Place;
  client: Place;
  onChange: (location: ServiceLocation) => void;
};

/** Cidade onde o serviço foi feito (cLocPrestacao): a da empresa, a do cliente ou outra, pelo CEP. */
function ServiceLocationField({ value, company, client, onChange }: ServiceLocationFieldProps) {
  const [cep, setCep] = useState("");
  const [message, setMessage] = useState("");
  // Só a última busca de CEP vale
  const lastRequest = useRef(0);

  function choose(place: Place) {
    lastRequest.current++;
    setCep("");
    setMessage("");
    onChange(locationFrom(place));
  }

  async function handleCep(raw: string) {
    const request = ++lastRequest.current;

    setCep(formatCep(raw));
    setMessage("");

    if (cepDigits(raw).length !== 8) return;

    try {
      setMessage("Buscando a cidade...");
      const found = await lookupCep(raw);

      if (request !== lastRequest.current) return;

      if (!found?.cityCode) {
        setMessage("CEP não encontrado.");
        return;
      }

      setMessage("");
      onChange({ serviceCity: found.city, serviceState: found.state, serviceCityCode: found.cityCode });
    } catch (error) {
      if (request === lastRequest.current) {
        setMessage(error instanceof Error ? error.message : "Não foi possível consultar o CEP agora.");
      }
    }
  }

  return (
    <div className="arc-field">
      <label htmlFor="nfse-location-cep">
        Cidade onde o serviço foi feito <span className="svc-required">obrigatório para emitir</span>
      </label>
      <div className="nfse-location">
        <strong className={value.serviceCityCode ? "" : "is-missing"}>
          {value.serviceCityCode
            ? `${formatCityState(value.serviceCity, value.serviceState)} · ${value.serviceCityCode}`
            : "Falta escolher"}
        </strong>
        <button type="button" className="svc-text-button" disabled={!company?.city_code} onClick={() => choose(company)}>
          Cidade da empresa
        </button>
        <button type="button" className="svc-text-button" disabled={!client?.city_code} onClick={() => choose(client)}>
          Cidade do cliente
        </button>
        <input
          id="nfse-location-cep"
          type="text"
          inputMode="numeric"
          placeholder="Outra: digite o CEP"
          maxLength={9}
          value={cep}
          onChange={event => void handleCep(event.target.value)}
        />
      </div>
      {message && <small className="arc-hint" role="status">{message}</small>}
    </div>
  );
}

export default ServiceLocationField;
