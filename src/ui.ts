import qrcode from "qrcode-generator";
import type { Person } from "./core/state";

export const SITE_LABEL = "inyourfacecomedy.ch";
export const SITE_HANDLE = "inyourfacecomedy";
export const SITE_QR = "https://inyourfacecomedy.ch/calendar/?utm_source=qr&utm_medium=referral&utm_campaign=stage-timer";

const UTM = "utm_source=qr&utm_medium=referral&utm_campaign=stage-timer";
export const FOLLOW_QR = `https://inyourfacecomedy.ch/follow/?${UTM}`;
/** A page on the site, tagged so the visit shows up as coming from the tablet's QR codes. */
export const tracked = (url: string) => `${url}${url.includes("?") ? "&" : "?"}${UTM}`;
export const igUrl = (handle: string) => `https://www.instagram.com/${encodeURIComponent(handle)}/`;

export function esc(s: string): string {
  return s.replace(/[&<>"']/g, (c) => ({ "&": "&amp;", "<": "&lt;", ">": "&gt;", '"': "&quot;", "'": "&#39;" })[c]!);
}

export function qrSvg(text: string): string {
  const qr = qrcode(0, "M");
  qr.addData(text);
  qr.make();
  return qr.createSvgTag({ scalable: true, margin: 2 });
}

export function initials(name: string): string {
  return name
    .split(/\s+/)
    .filter(Boolean)
    .slice(0, 2)
    .map((w) => w[0].toUpperCase())
    .join("");
}

export function avatar(p: Person, cls = "avatar"): string {
  return p.photo
    ? `<span class="${cls}"><img src="/${esc(p.photo)}" alt=""></span>`
    : `<span class="${cls} avatar--none">${esc(initials(p.name))}</span>`;
}

export const at = (handle: string) => (handle ? `@${handle}` : "");

export type Version = { version: string; commit: string; built: string };

const shortDate = (iso: string | undefined) => {
  if (!iso) return "";
  const d = new Date(iso);
  return Number.isNaN(d.getTime())
    ? ""
    : new Intl.DateTimeFormat("en-GB", { day: "numeric", month: "short", hour: "2-digit", minute: "2-digit", timeZone: "Europe/Zurich" }).format(d);
};

/** One line that says which build is running and how fresh its content is. */
export function versionLine(v: Version | null, pack: { built: string; refreshed?: string; comedians: unknown[] }): string {
  const app = v ? `v${v.version} (${v.commit}), built ${shortDate(v.built)}` : "version unknown";
  const content = pack.comedians.length
    ? `${pack.comedians.length} comedians, ${pack.refreshed ? "refreshed " + shortDate(pack.refreshed) : "from the build of " + shortDate(pack.built)}`
    : "no content pack";
  return `${app} · ${content}`;
}
