# Guide: using the base classes

- [How a request runs](#how-a-request-runs)
- [Create a new API](#create-a-new-api)
- [Override a method](#override-a-method)
- [Add your own endpoint](#add-your-own-endpoint)
- [Data that belongs to a customer](#data-that-belongs-to-a-customer)
- [Rules to follow](#rules-to-follow)

## How a request runs

The base decides **how** a request runs. The child decides **what** is saved.

`PATCH /quotes/5` goes through these steps:

| Step | Where | What happens |
|---|---|---|
| 1 | `BaseController.handleUpdate` | reads the id and the body |
| 2 | `BaseService.handleUpdate` | starts `updateFlow` |
| 3 | `BaseService.updateFlow` | checks sign-in (401), write access (403), that the caller can see the row (404), and the input (400) |
| 4 | **`QuoteService.update`** | works out the new total and saves it |
| 5 | `BaseController.handleUpdate` | sends the answer |

You write step 4. Create and delete work the same way, through `createFlow` and `deleteFlow`.

## Create a new API

This example adds `/suppliers`.

**1. Add the table** to `prisma/schema.prisma`, then run `npx prisma db push`.

```prisma
model Supplier {
  id      Int    @id @default(autoincrement())
  name    String
  country String
}
```

**2. Add the service** in `src/suppliers/SupplierService.ts`.

```ts
import type { Supplier } from '@prisma/client';
import { z } from 'zod';
import { BaseService } from '../base/BaseService';

const schema = z.object({ name: z.string().trim().min(1), country: z.string().trim().min(1) }).strict();

export class SupplierService extends BaseService<Supplier> {
  // What a caller may filter and sort by.
  protected readonly fields = { id: 'number', name: 'string', country: 'string' } as const;
  protected readonly createSchema = schema;
  protected readonly updateSchema = schema.partial();

  constructor() {
    super('supplier'); // the Prisma model name
  }

  protected create(data: any) {
    return this.model.create({ data });
  }

  protected update(id: number, _existing: Supplier, data: any) {
    return this.model.update({ where: { id }, data });
  }

  protected delete(id: number) {
    return this.model.delete({ where: { id } });
  }
}
```

**3. Add the controller** in `src/suppliers/SupplierController.ts`.

```ts
import { BaseController } from '../base/BaseController';
import type { SupplierService } from './SupplierService';

export class SupplierController extends BaseController<SupplierService> {}
```

**4. Register it** in `src/app.ts`, next to the other two.

```ts
app.use('/suppliers', new SupplierController(new SupplierService()).routes());
```

You now have five endpoints, with sorting, pages, filters and access checks:

| Endpoint | Who can use it |
|---|---|
| `GET /suppliers` | everyone signed in |
| `GET /suppliers/1` | everyone signed in |
| `POST /suppliers` | admins |
| `PATCH /suppliers/1` | admins |
| `DELETE /suppliers/1` | admins |

**5. Add a test** in `tests/`. Test the rules you wrote. The base already has its own tests.

## Override a method

Override the smallest part that solves the problem.

| You want to | Override | Example |
|---|---|---|
| filter by something that is not a column | `virtualFilters` | `expired` in `QuoteService` |
| return a related record with `?expands=` | `expandRelations` | `product` in `QuoteService` |
| return a calculated value with `?expands=` | `expandFunctions` | `daysToExpiry` in `QuoteService` |
| limit customers to their own rows | `ownerFilter` | `QuoteService` |
| let customers create records | `checkAuthorizationForCreate` | `QuoteService` |
| change how the list is loaded | `list` | `ProductService` hides archived products |
| change the HTTP answer | a `handle...` method in the controller | below |

**Add to the base: call `super`.** The base still does its work, and you add one thing.

```ts
protected list(args: ListArgs) {
  return super.list({ ...args, where: { AND: [args.where, { archived: false }] } });
}
```

Always keep `args.where` inside `AND`. It holds the caller's filters and the owner check, so dropping it would show customers other people's rows.

**Replace the base: do not call `super`.** Use this only when nothing in the base method fits.

**Change the HTTP answer** in the controller. This one adds a header to the list:

```ts
export class SupplierController extends BaseController<SupplierService> {
  async handleList(req: Request, res: Response) {
    res.set('Cache-Control', 'private, max-age=60');
    await super.handleList(req, res);
  }
}
```

## Add your own endpoint

Some actions are not a plain update. `POST /quotes/5/accept` is one. It needs two parts.

**In the service**, call a flow and pass your own action. Sign-in, access and "does it exist" are then already checked. The last argument is the input this action accepts, and `noInput` is an empty schema.

```ts
handleAccept(id: number, reqData: RequestData): Promise<Quote> {
  return this.updateFlow(
    id,
    reqData,
    async (existing) => {
      this.assertDraft(existing);
      return this.model.update({ where: { id, status: 'draft' }, data: { status: 'accepted' } });
    },
    noInput,
  );
}
```

**In the controller**, add the route:

```ts
protected customRoutes(router: Router): void {
  router.post('/:id/accept', (req, res) => this.handleAccept(req, res));
}

async handleAccept(req: Request, res: Response) {
  res.json(await this.service.handleAccept(this.recordId(req), this.requestData(req, res)));
}
```

## Data that belongs to a customer

`ownerFilter` decides what a customer can reach. Lists, single records, updates and deletes all use it.

| `ownerFilter` returns | Customers can |
|---|---|
| `null` (the default) | read every row, change none |
| `{ customerId }` | read and change only their own rows |
| `{ quote: { customerId } }` | read and change rows whose quote is theirs |

The last one is for a table that has no owner of its own, such as notes on a quote. In that case, check the parent on create too, because the new row does not exist yet:

```ts
protected ownerFilter(customerId: number) {
  return { quote: { customerId } };
}

protected async checkAuthorizationForCreate(caller: Caller, data: { quoteId: number }) {
  const where = caller.role === 'admin' ? { id: data.quoteId } : { id: data.quoteId, customerId: caller.id };
  if (!(await db.quote.findFirst({ where }))) throw notFound('quote');
}
```

## Rules to follow

1. **Never store request data on `this`.** One service object serves every request, so a second request would overwrite it. Use `reqData`.
2. **Keep business rules in the service.** The controller only reads the request and sends the answer.
3. **Start every custom action from a flow.** Calling `this.model` straight from a new `handle...` method skips the access checks.
4. **Never take a price or an owner from the request.** Work them out in `create` and `update`.
5. **Put filters in the database query.** Filtering after a page is loaded gives short pages and a wrong total.
6. **Throw the helpers in `errors.ts`** (`badRequest`, `forbidden`, `notFound`). `app.ts` turns them into answers.
