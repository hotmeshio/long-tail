/** A NATS URL or a comma-separated list of them, one per cluster node, as nats.js `servers`. */
export function natsServers(url: string): string[] {
  return url.split(',').map((server) => server.trim()).filter(Boolean);
}
