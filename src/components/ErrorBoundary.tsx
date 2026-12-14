import React from 'react';

interface ErrorBoundaryState {
  hasError: boolean;
}

export class ErrorBoundary extends React.Component<
  { children: React.ReactNode },
  ErrorBoundaryState
> {
  constructor(props: { children: React.ReactNode }) {
    super(props);
    this.state = { hasError: false };
  }

  static getDerivedStateFromError(): ErrorBoundaryState {
    return { hasError: true };
  }

  componentDidCatch(error: Error, info: React.ErrorInfo): void {
    console.error('Application error caught by ErrorBoundary:', error, info);
  }

  render() {
    if (this.state.hasError) {
      return (
        <div className="min-h-screen flex items-center justify-center bg-slate-50 dark:bg-[#090b10] text-slate-900 dark:text-slate-100 p-6">
          <div className="max-w-md w-full rounded-3xl border border-slate-200 dark:border-white/10 bg-white dark:bg-[#171c24] p-6 text-center shadow-xl space-y-4">
            <h1 className="text-xl font-extrabold">Bir şeyler ters gitti</h1>
            <p className="text-sm text-slate-600 dark:text-slate-300">
              Uygulama beklenmeyen bir hatayla karşılaştı. Sayfayı yenileyerek kaldığın yerden devam edebilirsin.
            </p>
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
