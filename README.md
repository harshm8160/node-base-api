# node-base-api

A small REST API that shows one idea: write the common parts of an API once, so each new resource needs almost no code.

Built with Express 5, Prisma, TypeScript and SQLite.

I designed this pattern for a larger Node.js system at work. This is a fresh, much smaller version with sample data. It contains no client code.

## The idea

Most resources need the same things: list, get, create, update, delete, sorting, pages, filters and access checks. Here, `BaseService` and `BaseController` handle them.

A plain resource only describes its fields. This is the main part of `ProductService`:

```ts
export class ProductService extends BaseService<Product> {
  protected readonly name = 'Product';
  protected readonly model = db.product;
  protected readonly fields = { id: 'number', name: 'string', color: 'string' /* ... */ } as const;
  protected readonly createSchema = schema;
  protected readonly updateSchema = schema.partial();
}
```

A resource with its own rules changes only what is different. `QuoteService` works out the price, lets customers see only their own quotes, and locks a quote once it is accepted.

## Run it

You need Node.js 22.12 or newer.

```bash
npm install
cp .env.example .env     # on Windows: copy .env.example .env
npm run setup            # creates the database and adds 4 products
npm run dev              # http://localhost:3000
```

Try it in a second terminal:

```bash
# Grey products, most expensive first
curl -H "x-user-id: 1" -H "x-role: admin" \
  "http://localhost:3000/products?color=grey&sort=-pricePerSqmCents"

# Customer 10 asks for a quote for 20 m² of product 1
curl -X POST http://localhost:3000/quotes \
  -H "x-user-id: 10" -H "x-role: customer" -H "content-type: application/json" \
  -d '{"productId": 1, "areaSqm": 20}'
```

Run the tests with `npm test`. They use their own database file.

## List options

| Option | Example |
|---|---|
| Page | `?page=2&pageSize=10` (100 at most) |
| Sort | `?sort=name` or `?sort=-name` |
| Exact match | `?color=grey` |
| Part of a text | `?name_like=paver` |
| Range | `?pricePerSqmCents_min=5000&pricePerSqmCents_max=7000` |
| Computed filter | `/quotes?expired=true` |

An unknown field gets a 400, so a typing mistake never returns the wrong list.

## Problems this design avoids

**Two requests mixing up.** One service object serves every request. If it stored the current user, a second request could change that user while the first waits for the database, and skip an access check. So the caller is passed to every method and never stored. A test runs two requests at the same time to prove it.

**Rows repeating between pages.** When many rows have the same sort value, a database may order them differently each time. The id is always the last sort field, so the order is fixed.

**Wrong totals.** `expired` is not a column, but it still becomes a database condition. Filtering after fetching a page would leave pages short and make the total wrong.

**Showing which records exist.** A quote that belongs to someone else gets the same 404 as one that does not exist.

**Prices sent by the caller.** The quote total always comes from the product price in the database.

## Not included

- **Real sign-in.** `demoAuth.ts` trusts two headers, so do not use it in a real app. Replace it with a check of a signed token.
- **Database migrations.** `prisma db push` is enough for a demo. A real project should use `prisma migrate`.

## Where to look

```
src/base/BaseService.ts      the shared logic and the parts a child can change
src/base/BaseController.ts   connects HTTP to a service
src/base/listQuery.ts        sorting, pages and filters
src/products/                a plain resource
src/quotes/                  a resource with its own rules
tests/api.test.ts            what the API promises
```

## About AI

Claude Code wrote most of this code from my design. The tests check the behaviour described above.
