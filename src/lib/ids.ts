import { randomBytes, randomInt, createHash } from "node:crypto";

const ALPHABET = "ABCDEFGHJKLMNPQRSTUVWXYZ23456789";

export function shortCode(length = 6): string {
  let out = "";
  for (let i = 0; i < length; i++) out += ALPHABET[randomInt(ALPHABET.length)];
  return out;
}

export function bookingRef(): string {
  return `WM-${shortCode(4)}-${shortCode(4)}`;
}

export function tripRef(): string {
  return `TR-${shortCode(4)}-${shortCode(4)}`;
}

export function referralCode(username: string): string {
  return `${username.replace(/[^a-zA-Z0-9]/g, "").slice(0, 8).toUpperCase()}${shortCode(4)}`;
}

export function boardingPin(): string {
  return String(randomInt(1000, 9999));
}

export function randomToken(bytes = 24): string {
  return randomBytes(bytes).toString("base64url");
}

export function sha256(value: string): string {
  return createHash("sha256").update(value).digest("hex");
}

/** Rotating QR credential: changes every 30 seconds. */
export function rotatingQrCode(secret: string, at: number = Date.now()): string {
  const step = Math.floor(at / 30_000);
  return createHash("sha256").update(`${secret}:${step}`).digest("hex").slice(0, 16);
}

export function verifyRotatingQr(secret: string, code: string, at: number = Date.now()): boolean {
  return rotatingQrCode(secret, at) === code || rotatingQrCode(secret, at - 30_000) === code;
}
