export class ApiError extends Error {
  constructor(status, code, message, fields) {
    super(message);
    this.status = status;
    this.code = code;
    this.fields = fields;
  }
}

export const badRequest   = (msg, fields) => new ApiError(400, 'validation_error', msg, fields);
export const unauthorized = (msg = 'Sign in to continue.') => new ApiError(401, 'unauthenticated', msg);
export const forbidden    = (msg = 'You do not have access to that.') => new ApiError(403, 'forbidden', msg);
export const notFound     = (msg = 'Not found.') => new ApiError(404, 'not_found', msg);
export const conflict     = (msg) => new ApiError(409, 'conflict', msg);
export const rateLimited   = (msg = 'Slow down a moment.') => new ApiError(429, 'rate_limited', msg);
