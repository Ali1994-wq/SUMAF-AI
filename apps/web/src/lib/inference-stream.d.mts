export function readInferenceStream<T>(
  response: Response,
  onEvent: (event: any) => void,
  resolveError: (payload: any) => string
): Promise<T>;
