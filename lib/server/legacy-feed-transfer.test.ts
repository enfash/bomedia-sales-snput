import { PGlite } from '@electric-sql/pglite';
import { expect, it } from 'vitest';
import { createFeedReader, feedBlockQuery } from './legacy-feed-transfer';

it('transfers only changed blocks and reconstructs historical edits, deletions and empty feeds', async () => {
  const db = await PGlite.create();
  try {
    await db.exec(`
      create schema bomedia;
      create table fixture(resource text primary key, rows jsonb);
      create function bomedia.api_legacy_feed(text) returns jsonb language sql stable as
        $$ select rows from fixture where resource = $1 $$;
    `);
    let sent: boolean[] = [];
    const read = createFeedReader(async (resource, signatures) => {
      const { rows } = await db.query<{ signature: string; body: string | null }>(feedBlockQuery, [resource, signatures]);
      sent = rows.map(row => row.body !== null);
      return rows;
    });
    const sales = Array.from({ length: 130 }, (_, id) => ({ id, balance: id, name: '₦ Print' }));
    const save = (resource: string, rows: typeof sales) => db.query(
      'insert into fixture values ($1,$2) on conflict(resource) do update set rows=excluded.rows',
      [resource, JSON.stringify(rows)]);
    await save('sales', sales);
    expect(await read('sales')).toEqual(sales);
    expect(sent).toEqual([true, true, true]);
    expect(await read('sales')).toEqual(sales);
    expect(sent).toEqual([false, false, false]);
    sales[66].balance = 0;
    await save('sales', sales);
    expect(await read('sales')).toEqual(sales);
    expect(sent).toEqual([false, true, false]);
    await save('payments', sales.slice(0, 64));
    expect(await read('payments')).toEqual(sales.slice(0, 64));
    expect(sent).toEqual([true]);
    await save('sales', sales.slice(0, 64));
    expect(await read('sales')).toEqual(sales.slice(0, 64));
    expect(sent).toEqual([false]);
    await save('sales', []);
    expect(await read('sales')).toEqual([]);
  } finally {
    await db.close();
  }
}, 30_000);
