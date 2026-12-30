export function collectProviderStream(
  upstream: Response,
  emit: (event: Record<string, unknown>) => void
): Promise<Response>;
