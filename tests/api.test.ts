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
    const res = await request(app).get('/products?color=grey&sort=-pricePerSqmCents&pageSize=2').set(admin);
    expect(res.status).toBe(200);
    expect(res.body.total).toBe(3);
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

  it('supports min, max and like', async () => {
    const range = await request(app).get('/products?pricePerSqmCents_min=6000&pricePerSqmCents_max=8000').set(admin);
    expect(range.body.total).toBe(3);
    const like = await request(app).get('/products?material_like=lime').set(admin);
    expect(like.body.total).toBe(1);
  });

  it('limits the page size', async () => {
    const res = await request(app).get('/products?pageSize=5000').set(admin);
    expect(res.body.pageSize).toBe(100);
  });

  it.each(['page=0', 'page=abc', 'sort=password', 'secret=1', 'constructor=1', 'pricePerSqmCents=abc', 'color=a&color=b'])(
    'answers 400 to ?%s',
    async (query) => {
      expect((await request(app).get(`/products?${query}`).set(admin)).status).toBe(400);
    },
  );
});

describe('products (no code of their own)', () => {
  it('creates, reads, updates and deletes', async () => {
    const body = { name: 'New', material: 'slate', color: 'blue', pricePerSqmCents: 4500 };
    const created = await request(app).post('/products').set(admin).send(body);
    expect(created.status).toBe(201);
    const url = `/products/${created.body.id}`;
    expect((await request(app).get(url).set(admin)).body).toMatchObject(body);
    expect((await request(app).patch(url).set(admin).send({ color: 'green' })).body.color).toBe('green');
    expect((await request(app).delete(url).set(admin)).status).toBe(204);
    expect((await request(app).get(url).set(admin)).status).toBe(404);
  });

  it('lets customers read but not write', async () => {
    expect((await request(app).get('/products').set(asha)).status).toBe(200);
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

  it('will not delete a product that quotes still use', async () => {
    await addQuote(10);
    expect((await request(app).delete(`/products/${limestoneId}`).set(admin)).status).toBe(409);
  });

  it('needs a caller', async () => {
    expect((await request(app).get('/products')).status).toBe(401);
  });
});

describe('quotes (override only what is different)', () => {
  it('works out the total from the product price', async () => {
    const res = await request(app).post('/quotes').set(asha).send({ productId: limestoneId, areaSqm: 20 });
    expect(res.status).toBe(201);
    expect(res.body).toMatchObject({ customerId: 10, totalCents: 100_000, status: 'draft' });
  });

  it('does not let the caller choose the total or the owner', async () => {
    const res = await request(app).post('/quotes').set(asha).send({ productId: limestoneId, areaSqm: 1, totalCents: 1, customerId: 20 });
    expect(res.status).toBe(400);
  });

  it('updates the total with the area, and locks an accepted quote', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).patch(`/quotes/${id}`).set(asha).send({ areaSqm: 3 })).body.totalCents).toBe(15_000);
    await request(app).patch(`/quotes/${id}`).set(asha).send({ status: 'accepted' });
    expect((await request(app).patch(`/quotes/${id}`).set(asha).send({ areaSqm: 9 })).status).toBe(400);
  });

  it('hides other customers’ quotes everywhere', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).get('/quotes').set(ravi)).body.total).toBe(0);
    expect((await request(app).get(`/quotes/${id}`).set(ravi)).status).toBe(404);
    expect((await request(app).patch(`/quotes/${id}`).set(ravi).send({ areaSqm: 5 })).status).toBe(404);
    expect((await request(app).delete(`/quotes/${id}`).set(ravi)).status).toBe(404);
    expect((await request(app).get('/quotes').set(admin)).body.total).toBe(1);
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
      async get(quoteId: number, caller: Caller) {
        if (caller.role === 'customer') {
          waiting();
          await gate;
        }
        return super.get(quoteId, caller);
      }
    }

    const service = new SlowQuoteService();
    const raviUpdate = service.update(id, { areaSqm: 99 }, { id: 20, role: 'customer' }).catch((error) => error);
    await raviIsWaiting;
    await service.update(id, { areaSqm: 2 }, { id: 1, role: 'admin' });
    release();

    expect(await raviUpdate).toMatchObject({ status: 404 });
    expect((await db.quote.findUniqueOrThrow({ where: { id } })).areaSqm).toBe(2);
  });

  it('counts and pages computed filters correctly', async () => {
    const past = new Date(Date.now() - 86_400_000);
    for (let i = 0; i < 6; i++) await addQuote(10, i % 2 ? { validUntil: past } : {});
    const res = await request(app).get('/quotes?expired=true&pageSize=2').set(asha);
    expect(res.body.total).toBe(3);
    expect(res.body.rows).toHaveLength(2);
  });

  it('always answers a computed filter with fresh data', async () => {
    const { id } = await addQuote(10);
    expect((await request(app).get('/quotes?expired=true').set(asha)).body.total).toBe(0);
    await db.quote.update({ where: { id }, data: { validUntil: new Date(0) } });
    expect((await request(app).get('/quotes?expired=true').set(asha)).body.total).toBe(1);
  });
});
