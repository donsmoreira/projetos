/** Um dado do prestador ou do tomador, só para conferir ("Falta preencher" em destaque). */
function PartyField({ label, value, missing }: { label: string; value: string | null | undefined; missing?: boolean }) {
  return (
    <div>
      <span>{label}</span>
      <strong className={missing ? "is-missing" : ""} title={value ?? ""}>
        {value?.trim() ? value : missing ? "Falta preencher" : "—"}
      </strong>
    </div>
  );
}

export default PartyField;
