import { Component } from "react";
import type { ReactNode } from "react";

import { TriangleAlert } from "lucide-react";

import Button from "../Button/Button";

import "../../routes/ModuleRoute.css";

type ErrorBoundaryProps = {
  /** Mudou (ex.: outra tela no menu): tenta mostrar o conteúdo de novo */
  resetKey?: string;
  children: ReactNode;
};

/** Se uma tela der erro, mostra um aviso no lugar dela, em vez de a página ficar em branco. */
class ErrorBoundary extends Component<ErrorBoundaryProps, { failed: boolean }> {
  state = { failed: false };

  static getDerivedStateFromError() {
    return { failed: true };
  }

  componentDidUpdate(previous: ErrorBoundaryProps) {
    if (this.state.failed && previous.resetKey !== this.props.resetKey) {
      this.setState({ failed: false });
    }
  }

  render() {
    if (!this.state.failed) {
      return this.props.children;
    }

    return (
      <div className="module-locked" role="alert">
        <TriangleAlert size={28} />
        <h2>Algo deu errado nesta tela</h2>
        <p>
          O que já foi salvo continua guardado. Recarregue a página para tentar de novo.
          Se o erro voltar, avise o suporte e conte o que você estava fazendo.
        </p>
        <Button onClick={() => window.location.reload()}>Recarregar página</Button>
      </div>
    );
  }
}

export default ErrorBoundary;
