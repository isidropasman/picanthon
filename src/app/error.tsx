'use client';

export default function ErrorPage({ reset }: { error: Error; reset: () => void }) {
  return (
    <div className="page">
      <h1 className="page-title">Algo salió mal</h1>
      <p className="mt-3 text-muted">Ocurrió un error. Volvé a intentarlo en unos minutos.</p>
      <button type="button" className="btn mt-6" onClick={reset}>
        Reintentar
      </button>
    </div>
  );
}
