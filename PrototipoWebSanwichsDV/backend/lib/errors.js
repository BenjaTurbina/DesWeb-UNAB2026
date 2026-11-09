// Prepara las respuestas y los errores que comparten las operaciones del servidor.
export class ApiError extends Error {
  constructor(status, code, message, fields = []) {
    super(message); Object.assign(this, { status, code, fields });
  }
}
export function ensure(condition, status, code, message) {
  if (!condition) throw new ApiError(status, code, message);
}
export function result(data, status = 200, meta) { return { data, status, ...(meta ? { meta } : {}) }; }
