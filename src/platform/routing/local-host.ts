const LOCALHOST_NAMES = new Set(["localhost", "127.0.0.1"]);
const IPV6_LOOPBACK_NAMES = new Set(["[::1]", "::1"]);

export interface LocalHostnameOptions {
  /** Allow reserved `*.localhost` subdomains. Defaults to true. */
  allowSubdomains?: boolean;
  /** Allow IPv6 loopback forms `[::1]` and `::1`. Defaults to true. */
  allowIpv6Loopback?: boolean;
}

/**
 * Extracts a lowercase hostname from a Host header while preserving IPv6 brackets.
 */
export function hostnameFromHostHeader(hostHeader: string | null | undefined): string {
  const host = (hostHeader ?? "").trim().toLowerCase();
  if (!host) return "";
  if (host.startsWith("[")) {
    const closing = host.indexOf("]");
    return closing === -1 ? host : host.slice(0, closing + 1);
  }
  return host.split(":")[0] ?? host;
}

/**
 * Returns true only for local loopback hosts, optionally including reserved
 * `.localhost` subdomains. Spoofed names such as `localhost.evil.com` are rejected.
 */
export function isLocalHostname(hostname: string, options: LocalHostnameOptions = {}): boolean {
  const host = hostname.trim().toLowerCase();
  if (!host) return false;
  if (LOCALHOST_NAMES.has(host)) return true;
  if ((options.allowIpv6Loopback ?? true) && IPV6_LOOPBACK_NAMES.has(host)) {
    return true;
  }
  return (options.allowSubdomains ?? true) && host.endsWith(".localhost");
}
