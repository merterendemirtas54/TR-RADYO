import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
  errorMessage: string;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false, errorMessage: '' };
  }

  static getDerivedStateFromError(error: Error): ErrorBoundaryState {
    return {
      hasError: true,
      errorMessage: error?.message ? String(error.message).slice(0, 180) : '',
    };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    try {
      const bootEl = document.getElementById('boot-splash');
      if (bootEl) bootEl.remove();
    } catch {
      // ignore
    }
    console.error('Application error caught by ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-[#eef0f5] dark:bg-[#06070b] text-slate-900 dark:text-slate-100 p-6">
          <div className="max-w-md w-full rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#171c24] p-6 text-center shadow-xl space-y-4">
            <h1 className="text-xl font-extrabold">Bir şeyler ters gitti</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Uygulama beklenmeyen bir hatayla karşılaştı. Sayfayı yenileyerek kaldığın yerden devam edebilirsin.
            </p>
            {this.state.errorMessage && (
              <p className="text-xs text-rose-600 dark:text-rose-400 break-words">
                {this.state.errorMessage}
              </p>
            )}
            <button
              type="button"
              onClick={() => window.location.reload()}
              className="min-h-[46px] px-6 rounded-2xl bg-rose-600 hover:bg-rose-700 text-white font-semibold text-sm cursor-pointer"
            >
              Sayfayı yenile
            </button>
          </div>
        </div>
      );
    }

    return this.props.children;
  }
}
