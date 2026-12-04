export class HttpError extends Error {
  constructor(
    public readonly statusCode: number,
    public readonly code: string,
    message: string,
    public readonly details?: Record<string, unknown>,
  ) {
    super(message);
    this.name = 'HttpError';
  }
}

export function badRequest(message: string, details?: Record<string, unknown>) {
  return new HttpError(400, 'bad_request', message, details);
}

export function unauthorized(message = 'You must be signed in') {
  return new HttpError(401, 'unauthorized', message);
}

export function forbidden(message = 'You do not have access to this board') {
  return new HttpError(403, 'forbidden', message);
}

export function notFound(message = 'Not found') {
  return new HttpError(404, 'not_found', message);
}

export function conflict(current: unknown, message = 'Card was changed by someone else') {
  return new HttpError(409, 'conflict', message, { error: 'conflict', current });
}
