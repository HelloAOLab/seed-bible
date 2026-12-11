# Grafana dashboards

Dashboards for the Seed Bible production stack, saved as Grafana JSON so they
can be reviewed and restored. They read the metrics described in
[../README.md](../README.md#telemetry-opentelemetry), plus the CasualOS, Redis
and Caddy metrics already collected in Prometheus.

| File                                                  | Dashboard                     | Answers                                                                                                                       |
| ----------------------------------------------------- | ----------------------------- | ----------------------------------------------------------------------------------------------------------------------------- |
| [overview.json](dashboards/overview.json)             | Seed Bible — Overview         | Is anything broken right now? One page of green/red tiles across every service.                                               |
| [ssr-server.json](dashboards/ssr-server.json)         | Seed Bible — SSR Server       | Traffic, errors, failed renders, latency by route, cache hit ratios, artifact-store reads, asset proxy, memory, error logs.   |
| [casualos-redis.json](dashboards/casualos-redis.json) | Seed Bible — CasualOS & Redis | Sign-in/records/files API errors and latency, websocket latency, outbound calls (e.g. sign-in emails), Redis health and logs. |
| [edge-caddy.json](dashboards/edge-caddy.json)         | Seed Bible — Edge (Caddy)     | Traffic and errors at the front door, busiest hosts, which backends Caddy thinks are down.                                    |

All four are tagged `seed-bible` and link to each other from the top bar. They
expect data sources with the UIDs `prometheus` and `loki`.

## Loading them into Grafana

In Grafana: **Dashboards → New → Import**, upload the file, then **Import**.
Importing a file whose `uid` already exists asks before overwriting it.

Or with the HTTP API, using a service account token that can write dashboards:

```bash
for f in server/grafana/dashboards/*.json; do
  jq '{dashboard: ., overwrite: true}' "$f" |
    curl -sf -X POST "$GRAFANA_URL/api/dashboards/db" \
      -H "Authorization: Bearer $GRAFANA_TOKEN" \
      -H "Content-Type: application/json" --data-binary @-
done
```

## Changing them

Edit the dashboard in Grafana, then **Share → Export → Export for sharing
externally: off** and replace the file here, so the copy in git stays the
source of truth.

## Things worth knowing

- **Failed page renders shows 0 until the first failure.** The counter
  `seedbible_ssr_render_failures_total` only exists in Prometheus once it has
  been incremented, so its panels use `or vector(0)`.
- **Caddy has a hostname per sandboxed extension frame** (`*.secure-ao-content.org`,
  hundreds of them). Per-host panels add those up as one "sandboxed frames" line.
- **Every Prometheus panel has a 1-minute minimum interval.** The SSR servers,
  CasualOS, Redis and Caddy all report once a minute. Without it Grafana
  assumes 15 seconds, narrows rate windows to 1 minute, and those windows
  often hold a single data point, so lines vanish. Keep it on new panels.
- **The log panels match on message text** written by `console.error` in
  `server/index.ts`. Rewording those messages means updating the query.
