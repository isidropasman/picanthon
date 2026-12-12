type LogFields = Record<string, string | number | boolean | null>;
type ErrorFields = Record<string, unknown>;

function write(level: 'info' | 'warn' | 'error', event: string, fields: ErrorFields = {}): void {
  const { cause, ...rest } = fields;
  const entry: Record<string, unknown> = { level, event, ts: new Date().toISOString() };
  // Solo primitivos: un objeto pasado por error no puede filtrar datos personales al log.
  for (const [k, v] of Object.entries(rest)) {
    if (v === null || ['string', 'number', 'boolean'].includes(typeof v)) entry[k] = v;
  }
  // Sin message: los errores de Postgres incluyen valores de la fila y pueden traer datos personales.
  if (cause instanceof Error) {
    const code = (cause as { code?: unknown }).code;
    entry.cause = { name: cause.name, code: typeof code === 'string' ? code : null };
  }
  process.stdout.write(`${JSON.stringify(entry)}\n`);
}

export const logger = {
  info: (event: string, fields?: LogFields) => write('info', event, fields),
  warn: (event: string, fields?: LogFields) => write('warn', event, fields),
  error: (event: string, fields?: ErrorFields) => write('error', event, fields),
};
