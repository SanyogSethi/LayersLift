import { Component, type ErrorInfo, type ReactNode } from 'react';
import { Notice } from './components';

interface Props {
  label: string;
  children: ReactNode;
}

interface State {
  errorMessage: string | null;
}

export class ErrorBoundary extends Component<Props, State> {
  override state: State = { errorMessage: null };

  static getDerivedStateFromError(error: Error): State {
    return { errorMessage: `${error.name}: ${error.message}` };
  }

  override componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error(`[LayersLift:ErrorBoundary:${this.props.label}]`, error, info);
  }

  override render(): ReactNode {
    if (this.state.errorMessage) {
      return (
        <Notice tone="danger">
          <strong>{this.props.label} encountered an error.</strong> Other modules are unaffected.
          <div className="ll-mono" style={{ marginTop: '4px', fontSize: '12px' }}>
            {this.state.errorMessage}
          </div>
        </Notice>
      );
    }
    return this.props.children;
  }
}
