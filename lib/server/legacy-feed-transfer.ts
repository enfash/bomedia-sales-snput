// The caller still receives an authoritative, ordered snapshot. PostgreSQL sends
// a block's contents only when this server does not already have that exact block.
export const feedBlockQuery = `
  with blocks as (
    select (pos - 1) / 64 as block, jsonb_agg(item order by pos)::text as body
    from jsonb_array_elements(bomedia.api_legacy_feed($1)) with ordinality as feed(item, pos)
    group by (pos - 1) / 64
  ), signed as materialized (
    select block, body, encode(sha256(convert_to(body, 'UTF8')), 'hex') as signature from blocks
  )
  select signature, case when signature = ($2::jsonb ->> block::int) then null else body end as body
  from signed order by block
`;

type FeedBlock = { signature: string; body: string | null };
type SavedBlock = { signature: string; body: string };
type ReadBlocks = (resource: string, signatures: string) => Promise<FeedBlock[]>;

export function createFeedReader(readBlocks: ReadBlocks) {
  // One snapshot per large feed, local to this database connection and server instance.
  const snapshots = new Map<string, SavedBlock[]>();
  return async (resource: 'sales' | 'payments') => {
    const previous = snapshots.get(resource) ?? [];
    const blocks = await readBlocks(resource, JSON.stringify(previous.map(block => block.signature)));
    const next = blocks.map(({ signature, body }, index) => {
      if (body !== null) return { signature, body };
      const saved = previous[index];
      if (saved?.signature !== signature) throw new Error('Feed block could not be reconstructed');
      return saved;
    });
    // Each request reconstructs from its own snapshot, including concurrent requests.
    const rows = next.flatMap(block => JSON.parse(block.body) as Record<string, unknown>[]);
    snapshots.set(resource, next);
    return rows;
  };
}
