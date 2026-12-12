// Where a phone page finds its pairing key. A link wins over what the phone kept, so a fresh
// QR scan or pass always replaces an old key. The cookie is there for the home screen icon:
// an icon has its own storage, but an iPhone copies the page's cookies into it when it is made.

export type KeySources = { hash: string; search: string; stored: string; cookie: string };
export type KeyFound = { key: string; from: "link" | "kept" | "none" };

const KEY = /^[A-Za-z0-9]+$/;
export const KEY_COOKIE = "timer-key";

export function findKey(src: KeySources): KeyFound {
  const inHash = src.hash.match(/k=([A-Za-z0-9]+)/)?.[1];
  const inSearch = src.search.match(/[?&]k=([A-Za-z0-9]+)/)?.[1];
  const link = inHash ?? inSearch;
  if (link) return { key: link, from: "link" };
  const inCookie = src.cookie
    .split(";")
    .map((c) => c.trim())
    .find((c) => c.startsWith(KEY_COOKIE + "="))
    ?.slice(KEY_COOKIE.length + 1);
  const kept = [src.stored, inCookie ?? ""].find((k) => KEY.test(k));
  return kept ? { key: kept, from: "kept" } : { key: "", from: "none" };
}

/** The cookie that carries the key into a home screen icon. A year, this site only. */
export const keyCookie = (key: string) => `${KEY_COOKIE}=${key}; path=/; max-age=31536000; SameSite=Lax`;

/**
 * Name under the home screen icon. It carries the day, because an icon holds the tablet's address
 * on one WiFi and Harry makes a new one per show: "ST 12.12" is the one from 12 December.
 */
export const iconName = (d: Date) => `ST ${d.getDate()}.${d.getMonth() + 1}`;
