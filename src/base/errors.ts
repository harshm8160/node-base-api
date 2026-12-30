/** An error the API is allowed to show to the caller. Anything else becomes a plain 500. */
export class ApiError extends Error {
  constructor(public status: number, message: string, public details?: unknown) {
    super(message);
  }
}

export const badRequest = (message: string, details?: unknown) => new ApiError(400, message, details);
export const unauthorized = () => new ApiError(401, 'Please sign in');
export const forbidden = () => new ApiError(403, 'You are not allowed to do this');
export const notFound = (name: string) => new ApiError(404, `This ${name} does not exist`);
