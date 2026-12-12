import type { ReactNode } from "react";

import { Lock } from "lucide-react";

import { useCompany, usePermissions } from "../hooks/useCompany";
import type { ModuleKey } from "../types/permissions";

import "./ModuleRoute.css";

type ModuleRouteProps = {
  /** Tela com permissão própria (precisa de "Ver") */
  module?: ModuleKey;
  /** Recurso extra do plano (ex.: conciliacao) */
  feature?: string;
  /** Só a conta master (ID 1) */
  master?: boolean;
  children: ReactNode;
};

function Locked({ title, text }: { title: string; text: string }) {
  return (
    <div className="module-locked">
      <Lock size={28} />
      <h2>{title}</h2>
      <p>{text}</p>
    </div>
  );
}

/** Só mostra a tela se ela fizer parte do plano e o usuário tiver "Ver" nela. */
function ModuleRoute({ module, feature, master, children }: ModuleRouteProps) {
  const { features, hasFeature } = useCompany();
  const { canView } = usePermissions(module ?? "painel");

  if (master) {
    return features.isMaster
      ? <>{children}</>
      : <Locked title="Área da conta master" text="Só a conta master do sistema (ID 1) acessa esta tela." />;
  }

  const outOfPlan = (module && features.disabled.includes(module)) || (feature && !hasFeature(feature));

  if (features.status === "suspenso") {
    return <Locked title="Acesso suspenso" text="O acesso desta conta está suspenso. Fale com a ARC para regularizar." />;
  }

  if (outOfPlan) {
    return (
      <Locked
        title="Esta tela não faz parte do seu plano"
        text={`Plano atual: ${features.plan ?? "—"}. Para liberar, fale com a ARC.`}
      />
    );
  }

  if (!module || canView) {
    return <>{children}</>;
  }

  return (
    <Locked
      title="Você não tem acesso a esta tela"
      text="Peça ao administrador da empresa para liberar em Configurações → Usuários e permissões."
    />
  );
}

export default ModuleRoute;
