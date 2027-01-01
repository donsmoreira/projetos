import {
  BrowserRouter,
  Navigate,
  Route,
  Routes
} from "react-router-dom";

import MainLayout from "../layouts/MainLayout/MainLayout";
import ProtectedRoute from "./ProtectedRoute";
import CompanyGate from "./CompanyGate";
import ModuleRoute from "./ModuleRoute";

import Login from "../pages/Login/Login";
import Signup from "../pages/Signup/Signup";
import ForgotPassword from "../pages/ForgotPassword/ForgotPassword";
import Dashboard from "../pages/Dashboard/Dashboard";
import Clients from "../pages/Clients/Clients";
import Agenda from "../pages/Agenda/Agenda";
import Suppliers from "../pages/Suppliers/Suppliers";
import Collaborators from "../pages/Collaborators/Collaborators";
import Patients from "../pages/Psychology/Patients";
import PatientDetail from "../pages/Psychology/PatientDetail";
import TherapySessions from "../pages/Psychology/TherapySessions";
import PsychCharges from "../pages/Psychology/PsychCharges";
import PsychDashboard from "../pages/Psychology/PsychDashboard";
import PsychReports from "../pages/Psychology/PsychReports";
import BankAccounts from "../pages/BankAccounts/BankAccounts";
import BankReconciliation from "../pages/BankReconciliation/BankReconciliation";
import FinancialMovements from "../pages/FinancialMovements/FinancialMovements";
import Services from "../pages/Services/Services";
import ServiceInvoices from "../pages/ServiceInvoices/ServiceInvoices";
import Products from "../pages/Products/Products";
import NfeImport from "../pages/NfeImport/NfeImport";
import StockMovements from "../pages/StockMovements/StockMovements";
import Payables from "../pages/Payables/Payables";
import Receivables from "../pages/Receivables/Receivables";
import CreditCards from "../pages/CreditCards/CreditCards";
import CardMachines from "../pages/CardMachines/CardMachines";
import Reports from "../pages/Reports/Reports";
import CashForecast from "../pages/CashForecast/CashForecast";
import CashBreaks from "../pages/CashBreaks/CashBreaks";
import CashClosings from "../pages/CashClosings/CashClosings";
import ManagementAccounts from "../pages/ManagementAccounts/ManagementAccounts";
import Cash from "../pages/Cash/Cash";
import CashRegisters from "../pages/Cash/CashRegisters";
import CashPos from "../pages/CashPos/CashPos";
import BusinessDimensions from "../pages/BusinessDimensions/BusinessDimensions";
import CompanySettings from "../pages/Settings/CompanySettings";
import UsersSettings from "../pages/Settings/UsersSettings";
import ProfileSettings from "../pages/Settings/ProfileSettings";
import CompaniesSettings from "../pages/Settings/CompaniesSettings";
import NewCompanySettings from "../pages/Settings/NewCompanySettings";
import IntegrationsSettings from "../pages/Settings/IntegrationsSettings";
import ActivityLogSettings from "../pages/Settings/ActivityLogSettings";
import MasterClients from "../pages/Master/MasterClients";
import MasterClientDetail from "../pages/Master/MasterClientDetail";
import MasterPlans from "../pages/Master/MasterPlans";
import MasterLogs from "../pages/Master/MasterLogs";
import GoogleReturn from "../pages/Settings/GoogleReturn";

function AppRoutes() {
  return (
    <BrowserRouter>
      <Routes>
        <Route
          path="/login"
          element={<Login />}
        />

        <Route
          path="/cadastro"
          element={<Signup />}
        />

        <Route
          path="/esqueci-senha"
          element={<ForgotPassword />}
        />

        <Route element={<ProtectedRoute />}>
          {/* Só entra no sistema com uma empresa aberta */}
          <Route element={<CompanyGate />}>
          <Route element={<MainLayout />}>
            <Route
              index
              element={<ModuleRoute module="painel"><Dashboard /></ModuleRoute>}
            />

            <Route
              path="agenda"
              element={<ModuleRoute module="agenda"><Agenda /></ModuleRoute>}
            />
            <Route
              path="clientes"
              element={<ModuleRoute module="clientes"><Clients /></ModuleRoute>}
            />

            <Route
              path="fornecedores"
              element={<ModuleRoute module="fornecedores"><Suppliers /></ModuleRoute>}
            />

            <Route
              path="colaboradores"
              element={<ModuleRoute module="colaboradores"><Collaborators /></ModuleRoute>}
            />

            <Route
              path="psicologia/painel"
              element={<ModuleRoute module="psicologia"><PsychDashboard /></ModuleRoute>}
            />

            <Route
              path="relatorios/sessoes-psicologia"
              element={<ModuleRoute module="psicologia"><PsychReports key="atendimentos" kind="atendimentos" /></ModuleRoute>}
            />

            <Route
              path="relatorios/financeiro-psicologia"
              element={<ModuleRoute module="psicologia"><PsychReports key="financeiro" kind="financeiro" /></ModuleRoute>}
            />

            <Route
              path="psicologia/pacientes"
              element={<ModuleRoute module="psicologia"><Patients /></ModuleRoute>}
            />

            <Route
              path="psicologia/pacientes/:id"
              element={<ModuleRoute module="psicologia"><PatientDetail /></ModuleRoute>}
            />

            <Route
              path="psicologia/sessoes"
              element={<ModuleRoute module="psicologia"><TherapySessions /></ModuleRoute>}
            />

            <Route
              path="psicologia/cobrancas"
              element={<ModuleRoute module="psicologia"><PsychCharges /></ModuleRoute>}
            />

            <Route
              path="bancos"
              element={<ModuleRoute module="contas_bancarias"><BankAccounts /></ModuleRoute>}
            />

            <Route
              path="servicos/notas"
              element={<ModuleRoute module="notas_servico"><ServiceInvoices /></ModuleRoute>}
            />

            <Route
              path="produtos/cadastro"
              element={<ModuleRoute module="produtos"><Products /></ModuleRoute>}
            />

            <Route
              path="produtos/importacao-nfe"
              element={<ModuleRoute module="importacao_nfe"><NfeImport /></ModuleRoute>}
            />

            <Route
              path="produtos/estoque"
              element={<ModuleRoute module="estoque"><StockMovements /></ModuleRoute>}
            />

            <Route
              path="servicos/cadastro"
              element={<ModuleRoute module="servicos"><Services /></ModuleRoute>}
            />

            <Route
              path="movimento-financeiro"
              element={<ModuleRoute module="contas_bancarias"><FinancialMovements /></ModuleRoute>}
            />

            <Route
              path="conciliacao"
              element={<ModuleRoute module="contas_bancarias" feature="conciliacao"><BankReconciliation /></ModuleRoute>}
            />

            <Route
              path="caixa"
              element={<ModuleRoute module="caixa"><Cash /></ModuleRoute>}
            />

            <Route
              path="caixa/pdv"
              element={<ModuleRoute module="caixa"><CashPos /></ModuleRoute>}
            />

            <Route
              path="caixa/cadastro"
              element={<ModuleRoute module="caixa"><CashRegisters /></ModuleRoute>}
            />

            <Route
              path="contas-pagar"
              element={<ModuleRoute module="contas_pagar"><Payables /></ModuleRoute>}
            />

            <Route
              path="contas-receber"
              element={<ModuleRoute module="contas_receber"><Receivables /></ModuleRoute>}
            />

            <Route
              path="cartoes"
              element={<ModuleRoute module="cartoes"><CreditCards /></ModuleRoute>}
            />

            <Route
              path="maquinas-de-cartao"
              element={<ModuleRoute module="contas_bancarias"><CardMachines /></ModuleRoute>}
            />

            <Route
              path="contas-gerenciais"
              element={<ModuleRoute module="contas_gerenciais"><ManagementAccounts /></ModuleRoute>}
            />

            <Route
              path="centros-de-custos"
              element={<ModuleRoute module="contas_gerenciais"><BusinessDimensions key="centro_custo" kind="centro_custo" /></ModuleRoute>}
            />

            <Route
              path="centros-de-lucros"
              element={<ModuleRoute module="contas_gerenciais"><BusinessDimensions key="centro_lucro" kind="centro_lucro" /></ModuleRoute>}
            />

            <Route
              path="unidades-de-negocios"
              element={<ModuleRoute module="contas_gerenciais"><BusinessDimensions key="unidade_negocio" kind="unidade_negocio" /></ModuleRoute>}
            />

            <Route
              path="relatorios"
              element={<ModuleRoute module="relatorios"><Reports /></ModuleRoute>}
            />
            <Route
              path="relatorios/fluxo-projetado"
              element={<ModuleRoute module="relatorios"><CashForecast /></ModuleRoute>}
            />
            <Route
              path="relatorios/fechamento-de-caixa"
              element={<ModuleRoute module="relatorios"><CashClosings /></ModuleRoute>}
            />
            <Route
              path="relatorios/quebra-de-caixa"
              element={<ModuleRoute module="relatorios"><CashBreaks /></ModuleRoute>}
            />

            <Route
              path="configuracoes"
              element={<Navigate to="/configuracoes/empresas" replace />}
            />

            {/* Endereço antigo da "Minha empresa" */}
            <Route
              path="configuracoes/empresa"
              element={<Navigate to="/configuracoes/empresas" replace />}
            />

            <Route
              path="configuracoes/empresas/nova"
              element={<NewCompanySettings />}
            />

            <Route
              path="configuracoes/empresas/:id"
              element={<CompanySettings />}
            />

            <Route
              path="configuracoes/usuarios"
              element={<UsersSettings />}
            />

            <Route
              path="configuracoes/perfil"
              element={<ProfileSettings />}
            />

            <Route
              path="configuracoes/empresas"
              element={<CompaniesSettings />}
            />

            <Route
              path="configuracoes/integracoes"
              element={<IntegrationsSettings />}
            />

            <Route
              path="configuracoes/atividades"
              element={<ActivityLogSettings />}
            />

            <Route
              path="master/clientes"
              element={<ModuleRoute master><MasterClients /></ModuleRoute>}
            />

            <Route
              path="master/clientes/:groupId"
              element={<ModuleRoute master><MasterClientDetail /></ModuleRoute>}
            />

            <Route
              path="master/planos"
              element={<ModuleRoute master><MasterPlans /></ModuleRoute>}
            />

            <Route
              path="master/registro"
              element={<ModuleRoute master><MasterLogs /></ModuleRoute>}
            />

            <Route
              path="integracoes/google/retorno"
              element={<GoogleReturn />}
            />
          </Route>
          </Route>
        </Route>

        <Route
          path="*"
          element={
            <Navigate
              to="/"
              replace
            />
          }
        />
      </Routes>
    </BrowserRouter>
  );
}

export default AppRoutes;