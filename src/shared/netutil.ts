export function isLoopbackAddress(addr: string | undefined | null): boolean {
  if (!addr) return false;
  const a = addr.replace(/^::ffff:/i, "").toLowerCase();
  return a === "127.0.0.1" || a === "::1" || a === "localhost";
}

export const BIND_HOST = "127.0.0.1";

export function refuseNonLocal(addr: string | undefined | null): string | null {
  // Bound servers only accept 127.0.0.1; remoteAddress can be empty at accept time.
  if (!addr) return null;
  if (isLoopbackAddress(addr)) return null;
  return `non-localhost refused: ${addr}`;
}
