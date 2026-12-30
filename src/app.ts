import express, { type NextFunction, type Request, type Response } from 'express';
import { BaseController } from './base/BaseController';
import { ApiError } from './base/errors';
import { demoAuth } from './demoAuth';
import { ProductService } from './products/ProductService';
import { QuoteService } from './quotes/QuoteService';

export function createApp(services = { products: new ProductService(), quotes: new QuoteService() }) {
  const app = express();
  app.use(express.json());
  app.use(demoAuth);

  app.use('/products', new BaseController(services.products).routes());
  app.use('/quotes', new BaseController(services.quotes).routes());

  app.use((_req, res) => {
    res.status(404).json({ error: 'Page not found' });
  });

  // One place for every error. Unexpected ones are logged, and the caller sees no details.
  app.use((error: any, _req: Request, res: Response, _next: NextFunction) => {
    if (error instanceof ApiError) {
      res.status(error.status).json({ error: error.message, details: error.details });
    } else if (error?.type === 'entity.parse.failed') {
      res.status(400).json({ error: 'The request body is not valid JSON' });
    } else if (error?.code === 'P2003') {
      res.status(409).json({ error: 'Other records still use this one' });
    } else if (error?.code === 'P2025') {
      res.status(404).json({ error: 'Record not found' }); // deleted by someone else a moment ago
    } else {
      console.error(error);
      res.status(500).json({ error: 'Something went wrong' });
    }
  });

  return app;
}
