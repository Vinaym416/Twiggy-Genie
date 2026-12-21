export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    this.name = 'HttpError';
    this.status = status;
    this.code = code;
  }
}

export function errorBody(status, code, message) {
  return {
    error: {
      code,
      message,
    },
  };
}
