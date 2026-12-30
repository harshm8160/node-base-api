import { Router, type Request, type Response } from 'express';
import type { BaseService, RequestData } from './BaseService';
import { notFound } from './errors';

/**
 * Connects HTTP to a service: reads the request, calls the service, sends the answer.
 * It holds no business rules. Errors go to one handler in app.ts, because Express 5
 * passes a rejected promise on by itself, so no method here needs try/catch.
 */
export class BaseController<Service extends BaseService<any>> {
  constructor(protected readonly service: Service) {}

  routes(): Router {
    const router = Router();
    this.customRoutes(router);
    router.get('/', (req, res) => this.handleList(req, res));
    router.get('/:id', (req, res) => this.handleDetail(req, res));
    router.post('/', (req, res) => this.handleCreate(req, res));
    router.patch('/:id', (req, res) => this.handleUpdate(req, res));
    router.delete('/:id', (req, res) => this.handleDelete(req, res));
    return router;
  }

  /** Extra endpoints of a child. They come first, so `/export` is not read as an id. */
  protected customRoutes(_router: Router): void {}

  async handleList(req: Request, res: Response) {
    res.json(await this.service.handleList(this.requestData(req, res)));
  }

  async handleDetail(req: Request, res: Response) {
    res.json(await this.service.handleDetail(this.recordId(req), this.requestData(req, res)));
  }

  async handleCreate(req: Request, res: Response) {
    res.status(201).json(await this.service.handleCreate(this.requestData(req, res)));
  }

  async handleUpdate(req: Request, res: Response) {
    res.json(await this.service.handleUpdate(this.recordId(req), this.requestData(req, res)));
  }

  async handleDelete(req: Request, res: Response) {
    await this.service.handleDelete(this.recordId(req), this.requestData(req, res));
    res.status(204).end();
  }

  protected requestData(req: Request, res: Response): RequestData {
    return { caller: res.locals.caller, body: req.body, query: req.query };
  }

  /** `/products/abc` cannot name a row, so it gets the same 404 as an id that does not exist. */
  protected recordId(req: Request): number {
    const raw = String(req.params.id);
    if (!/^[1-9]\d{0,8}$/.test(raw)) throw notFound('record');
    return Number(raw);
  }
}
