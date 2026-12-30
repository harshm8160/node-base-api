import { BaseController } from '../base/BaseController';
import type { ProductService } from './ProductService';

/** The five standard endpoints come from the base. */
export class ProductController extends BaseController<ProductService> {}
