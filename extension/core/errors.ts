export interface FormattedError {
  name: string;
  message: string;
  formatted: string;
}

export class ModuleIsolatedError extends Error {
  readonly moduleId: string;

  constructor(moduleId: string, cause: unknown) {
    const details = formatError(cause);
    super(details.formatted);
    this.name = 'ModuleIsolatedError';
    this.moduleId = moduleId;
  }
}

export function formatError(err: unknown): FormattedError {
  if (err instanceof Error) {
    const name = err.name || 'Error';
    const message = err.message || '(no message)';
    return { name, message, formatted: `${name}: ${message}` };
  }
  const message = String(err);
  return { name: 'UnknownError', message, formatted: `UnknownError: ${message}` };
}

/**
 * Runs a module handler inside an isolated boundary so one module's failure
 * never breaks another module or the extension shell.
 */
export async function runModuleIsolated<T>(
  moduleId: string,
  actionName: string,
  fn: () => Promise<T>,
  onError?: (moduleId: string, formatted: string) => void | Promise<void>,
): Promise<{ ok: true; value: T } | { ok: false; error: string }> {
  try {
    const value = await fn();
    return { ok: true, value };
  } catch (err) {
    const details = formatError(err);
    console.error(`[LayersLift:${moduleId}] ${actionName} failed:`, details.formatted, err);
    if (onError) {
      await Promise.resolve(onError(moduleId, details.formatted)).catch(() => undefined);
    }
    return { ok: false, error: details.formatted };
  }
}
