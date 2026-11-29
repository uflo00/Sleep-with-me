import { Component, type ErrorInfo, type ReactNode } from 'react';
import { RefreshCw } from 'lucide-react';

interface ErrorBoundaryProps {
  children: ReactNode;
}

interface ErrorBoundaryState {
  hasError: boolean;
  message: string;
}

export class ErrorBoundary extends Component<ErrorBoundaryProps, ErrorBoundaryState> {
  state: ErrorBoundaryState = { hasError: false, message: '' };

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      message: error?.message || 'An unexpected error occurred.',
    };
  }

  componentDidCatch(error: Error, info: ErrorInfo): void {
    console.error('Uncaught UI error:', error, info.componentStack);
  }

  private handleReload = () => {
    window.location.reload();
  };

  render(): ReactNode {
    if (!this.state.hasError) {
      return this.props.children;
    }

    return (
      <div className="flex min-h-screen items-center justify-center bg-[#07060D] px-6 text-[#E4DFF0]">
        <div
          role="alert"
          className="w-full max-w-md rounded-2xl border border-[#B6A5E0]/20 bg-[#100E1B] p-6 text-center shadow-2xl"
        >
          <h1 className="font-display text-xl font-semibold text-[#EAE6F3]">
            Something drifted off
          </h1>
          <p className="mt-2 text-sm text-[#9D94B4]">{this.state.message}</p>
          <button
            type="button"
            onClick={this.handleReload}
            className="mt-5 inline-flex min-h-[44px] items-center gap-2 rounded-xl bg-[#A288D9] px-5 text-sm font-semibold text-[#0B0914] transition-colors hover:bg-[#B8A3E3] focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-[#E4DFF0]"
          >
            <RefreshCw className="h-4 w-4" />
            Reload Player
          </button>
        </div>
      </div>
    );
  }
}
