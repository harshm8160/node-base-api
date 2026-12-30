import request from 'supertest';
import { beforeEach, describe, expect, it } from 'vitest';
import { createApp } from '../src/app';
import type { Caller } from '../src/base/BaseService';
import { db } from '../src/db';
import { QuoteService } from '../src/quotes/QuoteService';

const app = createApp();
const admin = { 'x-user-id': '1', 'x-role': 'admin' };
const asha = { 'x-user-id': '10', 'x-role': 'customer' };
const ravi = { 'x-user-id': '20', 'x-role': 'customer' };

let limestoneId: number;

beforeEach(async () => {
  await db.quote.deleteMany();
  await db.product.deleteMany();
  await db.product.createMany({
    data: [
      { name: 'A', material: 'limestone', color: 'grey', pricePerSqmCents: 5000 },
      { name: 'B', material: 'basalt', color: 'black', pricePerSqmCents: 7000 },
      { name: 'C', material: 'basalt', color: 'grey', pricePerSqmCents: 7000 },
      { name: 'D', material: 'basalt', color: 'grey', pricePerSqmCents: 7000 },
      { name: 'E', material: 'marble', color: 'white', pricePerSqmCents: 9000 },
    ],
  });
  limestoneId = (await db.product.findFirstOrThrow({ where: { name: 'A' } })).id;
});

const addQuote = (customerId: number, extra = {}) =>
  db.quote.create({
    data: { customerId, productId: limestoneId, areaSqm: 1, totalCents: 5000, validUntil: new Date(Date.now() + 86_400_000), ...extra },
  });

describe('lists (from the base)', () => {
  it('filters, sorts and pages together', async () => {
    const res = await request(app).get('/products?filters[color]=grey&sort=-pricePerSqmCents&pageSize=2').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.totalCount).toBe(3);
    expect(res.body.rows).toHaveLength(2);
    expect(res.body.rows.every((row: any) => row.color === 'grey')).toBe(true);
  });

  it('never repeats or loses a row when sort values are equal', async () => {
    const names: string[] = [];
    for (const page of [1, 2, 3, 4, 5]) {
      const res = await request(app).get(`/products?sort=pricePerSqmCents&pageSize=1&page=${page}`).set(admin);
      names.push(res.body.rows[0].name);
    }
    // B, C and D cost the same, so the newest id comes first.
    expect(names).toEqual(['A', 'D', 'C', 'B', 'E']);
  });

  it('supports gte, lte, like and in', async () => {
    const range = await request(app).get('/products?filters[pricePerSqmCents][gte]=6000&filters[pricePerSqmCents][lte]=8000').set(admin);
    expect(range.body.totalCount).toBe(3);
    const like = await request(app).get('/products?filters[material][like]=lime').set(admin);
    expect(like.body.totalCount).toBe(1);
    const list = await request(app).get('/products?filters[color][in]=black,white').set(admin);
    expect(list.body.totalCount).toBe(2);
  });

  it('limits the page size', async () => {
    const res = await request(app).get('/products?pageSize=5000').set(admin);
    expect(res.body.pageSize).toBe(100);
  });

  it.each([
    'page=0',
    'page=abc',
    'sort=password',
    'color=grey',
    'filters=grey',
    'filters[secret]=1',
    'filters[constructor]=1',
    'filters[archived]=true',
    'filters[pricePerSqmCents]=abc',
    'filters[color][gte]=a',
    'filters[color]=a&filters[color]=b',
    'expands=secret',
  ])(
    'answers 400 to ?%s',
    async (query) => {
      expect((await request(app).get(`/products?${query}`).set(admin)).status).toBe(400);
    },
  );
});

describe('products (a simple child)', () => {
  it('creates, reads and updates', async () => {
    const body = { name: 'New', material: 'slate', color: 'blue', pricePerSqmCents: 4500 };
    const created = await request(app).post('/products').set(admin).send(body);
    expect(created.status).toBe(201);
    const url = `/products/${created.body.id}`;
    expect((await request(app).get(url).set(admin)).body).toMatchObject(body);
    expect((await request(app).patch(url).set(admin).send({ color: 'green' })).body.color).toBe('green');
  });

  it('archives on delete: old quotes keep the product, new ones cannot use it', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).delete(`/products/${limestoneId}`).set(admin)).status).toBe(204);
    expect((await request(app).get('/products').set(admin)).body.totalCount).toBe(4);
    expect((await request(app).get(`/quotes/${id}?expands=product`).set(asha)).body.product.name).toBe('A');
    const res = await request(app).post('/quotes').set(asha).send({ productId: limestoneId, areaSqm: 1 });
    expect(res.status).toBe(400);
  });

  it('lets customers read but not write', async () => {
    expect((await request(app).get('/products').set(asha)).status).toBe(200);
    const body = { name: 'New', material: 'slate', color: 'blue', pricePerSqmCents: 1 };
    expect((await request(app).post('/products').set(asha).send(body)).status).toBe(403);
    expect((await request(app).patch(`/products/${limestoneId}`).set(asha).send({ color: 'red' })).status).toBe(403);
    expect((await request(app).delete(`/products/${limestoneId}`).set(asha)).status).toBe(403);
  });

  it('rejects wrong data, unknown fields and broken JSON', async () => {
    const wrong = await request(app).post('/products').set(admin).send({ name: '', id: 5 });
    expect(wrong.status).toBe(400);
    const broken = await request(app).post('/products').set(admin).set('content-type', 'application/json').send('{"a":');
    expect(broken.status).toBe(400);
  });

  it.each(['abc', '12abc', '-1', '1.5', '0', '99999999999999'])('answers 404 to id %s', async (id) => {
    expect((await request(app).get(`/products/${id}`).set(admin)).status).toBe(404);
  });

  it('needs a caller', async () => {
    expect((await request(app).get('/products')).status).toBe(401);
    expect((await request(app).get(`/products/${limestoneId}`)).status).toBe(401);
    expect((await request(app).post('/products').send({})).status).toBe(401);
    expect((await request(app).delete(`/products/${limestoneId}`)).status).toBe(401);
  });
});

describe('quotes (a child with its own rules)', () => {
  it('works out the total from the product price', async () => {
    const res = await request(app).post('/quotes').set(asha).send({ productId: limestoneId, areaSqm: 20 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ customerId: 10, totalCents: 100_000, status: 'draft' });
  });

  it('does not let the caller choose the total or the owner', async () => {
    const res = await request(app).post('/quotes').set(asha).send({ productId: limestoneId, areaSqm: 1, totalCents: 1, customerId: 20 });
    expect(res.status).toBe(400);
  });

  it('updates the total with the area', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).patch(`/quotes/${id}`).set(asha).send({ areaSqm: 3 })).body.totalCents).toBe(15_000);
  });

  it('accepts a quote once, then locks it', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).patch(`/quotes/${id}`).set(asha).send({ status: 'accepted' })).status).toBe(400);
    expect((await request(app).post(`/quotes/${id}/accept`).set(asha)).body.status).toBe('accepted');
    expect((await request(app).post(`/quotes/${id}/accept`).set(asha)).status).toBe(400);
    expect((await request(app).patch(`/quotes/${id}`).set(asha).send({ areaSqm: 9 })).status).toBe(400);
    expect((await request(app).delete(`/quotes/${id}`).set(asha)).status).toBe(400);
  });

  it('will not accept an expired quote', async () => {
    const { id } = await addQuote(10, { validUntil: new Date(0) });
    expect((await request(app).post(`/quotes/${id}/accept`).set(asha)).status).toBe(400);
  });

  it('adds related and calculated values only when asked', async () => {
    const { id } = await addQuote(10);
    const plain = await request(app).get(`/quotes/${id}`).set(asha);
    expect(plain.body).not.toHaveProperty('product');
    const list = await request(app).get('/quotes?expands=product,daysToExpiry').set(asha);
    expect(list.body.rows[0]).toMatchObject({ product: { name: 'A' }, daysToExpiry: 1 });
  });

  it('hides other customers’ quotes everywhere', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).get('/quotes').set(ravi)).body.totalCount).toBe(0);
    expect((await request(app).get(`/quotes/${id}`).set(ravi)).status).toBe(404);
    expect((await request(app).patch(`/quotes/${id}`).set(ravi).send({ areaSqm: 5 })).status).toBe(404);
    expect((await request(app).post(`/quotes/${id}/accept`).set(ravi)).status).toBe(404);
    expect((await request(app).delete(`/quotes/${id}`).set(ravi)).status).toBe(404);
    expect((await request(app).get('/quotes').set(admin)).body.totalCount).toBe(1);
  });
});

describe('problems this design avoids', () => {
  it('keeps two requests at the same time apart', async () => {
    const { id } = await addQuote(10);

    // One shared service, slowed down so that the admin request arrives in the middle of Ravi's.
    let release!: () => void;
    const gate = new Promise<void>((resolve) => (release = resolve));
    let waiting!: () => void;
    const raviIsWaiting = new Promise<void>((resolve) => (waiting = resolve));
    class SlowQuoteService extends QuoteService {
      protected async fetchById(quoteId: number, caller: Caller) {
        if (caller.role === 'customer') {
          waiting();
          await gate;
        }
        return super.fetchById(quoteId, caller);
      }
    }

    const service = new SlowQuoteService();
    const raviUpdate = service
      .handleUpdate(id, { body: { areaSqm: 99 }, caller: { id: 20, role: 'customer' } })
      .catch((error) => error);
    await raviIsWaiting;
    await service.handleUpdate(id, { body: { areaSqm: 2 }, caller: { id: 1, role: 'admin' } });
    release();

    expect(await raviUpdate).toMatchObject({ status: 404 });
    expect((await db.quote.findUniqueOrThrow({ where: { id } })).areaSqm).toBe(2);
  });

  it('will not change a quote that was accepted a moment earlier', async () => {
    const { id } = await addQuote(10);
    class LateQuoteService extends QuoteService {
      protected async fetchById(quoteId: number, caller: Caller) {
        const quote = await super.fetchById(quoteId, caller);
        await db.quote.update({ where: { id }, data: { status: 'accepted' } }); // another request wins
        return quote;
      }
    }
    const reqData = { body: { areaSqm: 99 }, caller: { id: 10, role: 'customer' as const } };
    await expect(new LateQuoteService().handleUpdate(id, reqData)).rejects.toMatchObject({ code: 'P2025' });
    expect((await db.quote.findUniqueOrThrow({ where: { id } })).areaSqm).toBe(1);
  });

  it('counts and pages virtual filters correctly', async () => {
    const past = new Date(Date.now() - 86_400_000);
    for (let i = 0; i < 6; i++) await addQuote(10, i % 2 ? { validUntil: past } : {});
    const res = await request(app).get('/quotes?filters[expired]=true&pageSize=2').set(asha);
    expect(res.body.totalCount).toBe(3);
    expect(res.body.rows).toHaveLength(2);
  });

  it('always answers a virtual filter with fresh data', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).get('/quotes?filters[expired]=true').set(asha)).body.totalCount).toBe(0);
    await db.quote.update({ where: { id }, data: { validUntil: new Date(0) } });
    expect((await request(app).get('/quotes?filters[expired]=true').set(asha)).body.totalCount).toBe(1);
  });
});
