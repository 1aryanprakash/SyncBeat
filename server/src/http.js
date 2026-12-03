import { z, ZodError } from 'zod';
import multer from 'multer';

export class HttpError extends Error {
  constructor(status, code, message) {
    super(message);
    Object.assign(this, { status, code });
  }
}

export const fail = (status, code, message) => { throw new HttpError(status, code, message); };
export const ok = (res, data, status = 200) => res.status(status).json({ success: true, data, message: 'Success' });
export const id = z.string().regex(/^[a-f0-9]{24}$/i, 'Invalid identifier');
export const code = z.string().trim().toUpperCase().regex(/^[A-Z0-9]{8}$/, 'Enter an eight-character room code');
export const safeUrl = z.url({ protocol: /^https$/ });
export const escapeRegex = (value) => value.replace(/[.*+?^${}()|[\]\\]/g, '\\$&');
export const pageInput = z.object({
  search: z.string().trim().max(100).default(''),
  page: z.coerce.number().int().min(1).max(10000).default(1),
  limit: z.coerce.number().int().min(1).max(100).default(20),
  sort: z.enum(['-createdAt', 'createdAt', 'name', 'title']).default('-createdAt'),
});

export async function paginate(model, query, options, select) {
  const { page, limit, sort } = options;
  const [items, total] = await Promise.all([
    model.find(query).select(select || '').sort(sort + ' _id').skip((page - 1) * limit).limit(limit).lean(),
    model.countDocuments(query),
  ]);
  return { items, page, limit, total, totalPages: Math.ceil(total / limit) };
}

export function errorPayload(error) {
  if (error instanceof ZodError) {
    return { status: 400, error: { code: 'VALIDATION_ERROR', message: error.issues[0]?.message || 'Invalid input', details: error.issues.map(({ path, message }) => ({ path, message })) } };
  }
  if (error instanceof HttpError) return { status: error.status, error: { code: error.code, message: error.message, details: [] } };
  if (error instanceof multer.MulterError) return { status: error.code === 'LIMIT_FILE_SIZE' ? 413 : 400, error: { code: error.code, message: error.message, details: [] } };
  if (error.code === 11000) return { status: 409, error: { code: 'CONFLICT', message: 'A matching record already exists', details: [] } };
  if (error.status >= 400 && error.status < 500) return { status: error.status, error: { code: 'BAD_REQUEST', message: 'Invalid request', details: [] } };
  console.error(error);
  return { status: 500, error: { code: 'SERVER_ERROR', message: 'The request could not be completed', details: [] } };
}
export function handleError(error, _req, res, next) {
  if (res.headersSent) return next(error);
  const result = errorPayload(error);
  return res.status(result.status).json({ success: false, error: result.error });
}
