import type { NextFunction, Request, Response } from 'express';

/**
 * DEMO ONLY. It trusts two headers, so anyone can claim to be anyone.
 * A real API must check a signed token here and set the same `res.locals.caller`.
 */
export function demoAuth(req: Request, res: Response, next: NextFunction) {
  const id = Number(req.header('x-user-id'));
  const role = req.header('x-role');
  if (Number.isInteger(id) && id > 0 && (role === 'admin' || role === 'customer')) {
    res.locals.caller = { id, role };
  }
  next();
}
