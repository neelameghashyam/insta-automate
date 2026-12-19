import { z } from "zod";

export class ApiError extends Error {
  constructor(
    public readonly status: 400 | 401 | 403 | 404 | 409 | 413 | 422 | 429 | 500 | 502 | 503,
    public readonly code: string,
    message: string,
    public readonly details?: unknown,
  ) {
    super(message);
    this.name = "ApiError";
  }
}

export const badRequest = (message: string, details?: unknown) => new ApiError(400, "BAD_REQUEST", message, details);
export const notFound = (what = "Item") => new ApiError(404, "NOT_FOUND", `${what} not found.`);
export const conflict = (message: string, details?: unknown) => new ApiError(409, "CONFLICT", message, details);

/** Parse with a Zod schema, converting failures into a readable 400. */
export function parse<S extends z.ZodType>(schema: S, data: unknown): z.output<S> {
  const r = schema.safeParse(data);
  if (r.success) return r.data;
  const first = r.error.issues[0];
  const where = first?.path.length ? `${first.path.join(".")}: ` : "";
  throw new ApiError(400, "VALIDATION_FAILED", `${where}${first?.message ?? "Invalid input."}`, z.flattenError(r.error));
}
