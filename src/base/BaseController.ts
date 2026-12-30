import { Router, type Request, type Response } from 'express';
import type { BaseService, Caller } from './BaseService';
import { notFound, unauthorized } from './errors';

/**
 * Connects HTTP to a service: reads the request, calls the service, sends the answer.
 * It holds no business rules. Errors go to one handler in app.ts, because Express 5
 * passes a rejected promise on by itself, so no method here needs try/catch.
 */
export class BaseController {
  constructor(protected readonly service: BaseService<any>) {}

  routes(): Router {
    const router = Router();
    router.get('/', this.list);
    router.get('/:id', this.get);
    router.post('/', this.create);
    router.patch('/:id', this.update);
    router.delete('/:id', this.remove);
    return router;
  }

  list = async (req: Request, res: Response) => {
    res.json(await this.service.list(req.query, caller(res)));
  };

  get = async (req: Request, res: Response) => {
    res.json(await this.service.get(recordId(req), caller(res)));
  };

  create = async (req: Request, res: Response) => {
    res.status(201).json(await this.service.create(req.body, caller(res)));
  };

  update = async (req: Request, res: Response) => {
    res.json(await this.service.update(recordId(req), req.body, caller(res)));
  };

  remove = async (req: Request, res: Response) => {
    await this.service.remove(recordId(req), caller(res));
    res.status(204).end();
  };
}

function caller(res: Response): Caller {
  if (!res.locals.caller) throw unauthorized();
  return res.locals.caller;
}

/** `/products/abc` cannot name a row, so it gets the same 404 as an id that does not exist. */
function recordId(req: Request): number {
  const raw = String(req.params.id);
  if (!/^[1-9]\d{0,8}$/.test(raw)) throw notFound('Record');
  return Number(raw);
}
