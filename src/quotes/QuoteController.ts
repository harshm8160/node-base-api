import type { Request, Response, Router } from 'express';
import { BaseController } from '../base/BaseController';
import type { QuoteService } from './QuoteService';

/** The standard endpoints, plus one of its own. */
export class QuoteController extends BaseController<QuoteService> {
  protected customRoutes(router: Router): void {
    router.post('/:id/accept', (req, res) => this.handleAccept(req, res));
  }

  async handleAccept(req: Request, res: Response) {
    res.json(await this.service.handleAccept(this.recordId(req), this.requestData(req, res)));
  }
}
