import type { Facts } from "./facts.ts";

/** The set list: questions the helper can answer with no AI, from the listing and from what the builder wrote. */

export type Answer = { question: string; answer: string };
export type Item = Answer & { id: string; from: "listing" | "team"; words: ReadonlySet<string> };

const COMMON = new Set("a an and any are as at be by can could do does for from get give have how i in is it its me my of on or our please so tell that the their there this to us was we what when where which who why will with would you your".split(" "));
/** Different words for the same thing. Only for the questions every product gets. */
const SAME: Readonly<Record<string, string>> = { cost: "price", costs: "price", pricing: "price", prices: "price", much: "price", pay: "price", paid: "price", free: "price", plan: "price", plans: "price", latest: "new", recent: "new", update: "new", updates: "new", changed: "new", news: "new", about: "purpose", product: "purpose", app: "purpose" };

/** "phones" and "phone" are one word here. Short words and "-ss" are left alone. */
const one = (word: string): string => (word.length > 3 && /[^s]s$/.test(word) ? word.slice(0, -1) : word);

export function wordsOf(value: string): Set<string> {
  const found = value.toLowerCase().normalize("NFKD").replace(/\p{M}/gu, "").match(/[\p{L}\p{N}]+/gu) ?? [];
  return new Set(found.filter((word) => !COMMON.has(word) && !/^\p{L}$/u.test(word)).map((word) => (Object.hasOwn(SAME, word) ? SAME[word]! : one(word))));
}

export function setList(facts: Facts, own: readonly Answer[]): Item[] {
  const item = (id: string, question: string, answer: string | null, from: Item["from"], extra = ""): Item[] =>
    answer ? [{ id, question, answer, from, words: wordsOf(`${question} ${extra}`) }] : [];
  const news = facts.updates[0];
  const listing = [
    ...item("what", "What does it do?", facts.description, "listing", "purpose"),
    ...item("price", "How much is it?", facts.price, "listing", "price"),
    ...item("new", "What is new?", news ? news.text : null, "listing", "new"),
  ];
  const mine = own.flatMap((entry, index) => item(`own-${index}`, entry.question, entry.answer, "team"));
  // The builder's own words win over the listing's when both answer the same question.
  const taken = new Set(mine.flatMap((entry) => (["price", "new"] as const).filter((key) => entry.words.has(key) && entry.words.size === 1)));
  return [...listing.filter((entry) => !taken.has(entry.id as "price" | "new")), ...mine];
}

/** The item a typed question means, or null. A weak match is no match: saying "I do not know" beats a wrong answer. */
export function findItem(question: string, items: readonly Item[]): Item | null {
  const asked = wordsOf(question);
  if (!asked.size) return items.find((item) => item.question.toLowerCase() === question.trim().toLowerCase()) ?? null;
  const scored = items
    .map((item) => ({ item, hits: [...asked].filter((word) => item.words.has(word)).length }))
    .filter(({ hits }) => hits > 0 && hits / asked.size > 0.5)
    .sort((a, b) => b.hits - a.hits);
  return scored.length === 0 || (scored[1] && scored[1].hits === scored[0]!.hits) ? null : scored[0]!.item;
}
