import qrcode from "qrcode-generator";
import type { Person } from "./core/state";

export const SITE_LABEL = "inyourfacecomedy.ch";
export const SITE_HANDLE = "inyourfacecomedy";
export const SITE_QR = "https://inyourfacecomedy.ch/calendar/?utm_source=qr&utm_medium=referral&utm_campaign=stage-timer";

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
