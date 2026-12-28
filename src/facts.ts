/** Reads what a listing says about itself from Arcapush, and keeps the last good copy so the helper survives an outage. */

export type Facts = {
  name: string;
  tagline: string;
  description: string;
  website: string | null;
  price: string | null;
  updates: ReadonlyArray<{ text: string; date: string }>;
  listingUrl: string;
};

const FRESH_MS = 5 * 60_000;
const text = (value: unknown, max: number): string | null => (typeof value === "string" && value.trim() ? value.trim().slice(0, max) : null);

export function webLink(value: unknown): string | null {
  if (typeof value !== "string") return null;
  try {
    const url = new URL(value);
    return url.protocol === "https:" ? url.href : null;
  } catch {
    return null;
  }
}

/** Picks and checks each field. Anything unexpected is an error, not something to show a visitor. */
export function parseFacts(input: unknown): Facts {
  const raw = (input ?? {}) as Record<string, unknown>;
  const name = text(raw.name, 120);
  const tagline = text(raw.tagline, 300);
  const listingUrl = webLink(raw.listingUrl);
  if (raw.version !== 1 || !name || !tagline || !listingUrl) throw new Error("Arcapush sent facts this version cannot read. Update @blindspotlab/arcapush-agents.");
  const pricing = (raw.pricing ?? {}) as Record<string, unknown>;
  return {
    name,
    tagline,
    description: text(raw.description, 4000) ?? tagline,
    website: webLink(raw.website),
    price: text(pricing.text, 300),
    updates: (Array.isArray(raw.updates) ? raw.updates : []).slice(0, 5).flatMap((item: Record<string, unknown>) => {
      const body = text(item?.text, 500);
      return body ? [{ text: body, date: text(item.date, 10) ?? "" }] : [];
    }),
    listingUrl,
  };
}

/** Null means the listing is not live, so the helper turns itself off. */
export function factsReader(listing: string, base: string, get: typeof fetch, now: () => number): () => Promise<Facts | null> {
  const match = /^(product|agent)\/([A-Za-z0-9][A-Za-z0-9._-]{0,119})$/.exec(listing);
  if (!match) throw new Error('listing must look like "product/your-listing" or "agent/your-listing".');
  const address = `${base}/api/public/listings/${match[1]}/${match[2]}/facts`;
  let copy: { facts: Facts | null; until: number } | null = null;
  let loading: Promise<Facts | null> | null = null;

  const load = async (): Promise<Facts | null> => {
    try {
      const response = await get(address, { headers: { Accept: "application/json", "User-Agent": "arcapush-helper" }, redirect: "error", signal: AbortSignal.timeout(8000) });
      if (response.status !== 404 && !response.ok) throw new Error(`Arcapush answered ${response.status}`);
      const facts = response.status === 404 ? null : parseFacts(await response.json());
      copy = { facts, until: now() + FRESH_MS };
      return facts;
    } catch (error) {
      if (!copy) throw error;
      copy.until = now() + 60_000;
      return copy.facts;
    }
  };
  return async () => {
    if (copy && copy.until > now()) return copy.facts;
    // Many visitors at once still make one request.
    loading ??= load().finally(() => { loading = null; });
    return loading;
  };
}
