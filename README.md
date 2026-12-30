# node-base-api

A small REST API that shows one idea: write the common parts of an API once, so each new resource needs almost no code.

Built with Express 5, Prisma, TypeScript and SQLite.

I designed this pattern for a larger Node.js system at work. This is a fresh, much smaller version with sample data. It contains no client code.

## The idea

The base decides **how** a request runs: sign-in, access checks, validation, lists and errors. A child service decides **what** is saved.

```
request → BaseController → BaseService (checks) → your create / update / delete → answer
```

This is the main part of `ProductService`:

```ts
export class ProductService extends BaseService<Product> {
  protected readonly fields = { id: 'number', name: 'string', color: 'string' /* ... */ } as const;
  protected readonly createSchema = schema;
  protected readonly updateSchema = schema.partial();

  constructor() {
    super('product');
  }

  protected create(data) { return this.model.create({ data }); }
  protected update(id, existing, data) { return this.model.update({ where: { id }, data }); }
  protected delete(id) { return this.model.update({ where: { id }, data: { archived: true } }); }
}
```

`QuoteService` shows a child with real rules. It works out the price, limits customers to their own quotes, and has an extra action, `POST /quotes/:id/accept`.

**[Read the guide](docs/GUIDE.md)** to create a new API, override a method or add your own endpoint.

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
  "http://localhost:3000/products?filters\[color\]=grey&sort=-pricePerSqmCents"

# Customer 10 asks for a quote for 20 m² of product 1
curl -X POST http://localhost:3000/quotes \
  -H "x-user-id: 10" -H "x-role: customer" -H "content-type: application/json" \
  -d '{"productId": 1, "areaSqm": 20}'

# The same customer accepts quote 1
curl -X POST -H "x-user-id: 10" -H "x-role: customer" http://localhost:3000/quotes/1/accept
```

Run the tests with `npm test`. They use their own database file.

## List options

| Option | Example |
|---|---|
| Page | `?page=2&pageSize=10` (100 at most) |
| Sort | `?sort=name` or `?sort=-name` |
| Exact match | `?filters[color]=grey` |
| One of several | `?filters[color][in]=grey,black` |
| Part of a text | `?filters[name][like]=paver` |
| Range | `?filters[pricePerSqmCents][gte]=5000&filters[pricePerSqmCents][lte]=7000` |
| Virtual filter | `/quotes?filters[expired]=true` |
| Extra data | `/quotes?expands=product,daysToExpiry` |

An unknown field gets a 400, so a typing mistake never returns the wrong list.

## Problems this design avoids

**Two requests mixing up.** One service object serves every request. If it stored the current user, a second request could change that user while the first waits for the database, and skip an access check. So the request data is passed to every method and never stored. A test runs two requests at the same time to prove it.

**Rows repeating between pages.** When many rows have the same sort value, a database may order them differently each time. The id is always the last sort field, so the order is fixed.

**Wrong totals.** `expired` is not a column, but it still becomes a database condition. Filtering after fetching a page would leave pages short and make the total wrong.

**Showing which records exist.** A quote that belongs to someone else gets the same 404 as one that does not exist.

**Prices sent by the caller.** The quote total always comes from the product price in the database.

**Changing a quote while it is being accepted.** The save itself checks that the quote is still a draft. If it was accepted a moment earlier, the change is refused.

## Not included

- **Real sign-in.** `demoAuth.ts` trusts two headers, so do not use it in a real app. Replace it with a check of a signed token.
- **Database migrations.** `prisma db push` is enough for a demo. A real project should use `prisma migrate`.

## Where to look

```
src/base/BaseService.ts      the shared checks, and the parts a child can override
src/base/BaseController.ts   connects HTTP to a service
src/base/listQuery.ts        sorting, pages and filters
src/products/                a simple child
src/quotes/                  a child with its own rules and an extra endpoint
tests/api.test.ts            what the API promises
docs/GUIDE.md                how to use, override and extend the base
```

## About AI

Claude Code wrote most of this code from my design. The tests check the behaviour described above.
