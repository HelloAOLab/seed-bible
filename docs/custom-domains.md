# Custom domains for Custom Brandings

A Custom Branding can have its own web address, such as `bible.gracechurch.org`. Anyone who opens that address sees Seed Bible with the branding already applied: its name, logo, colors and default translation. They don't need a special `?customization=` link.

This guide has two parts:

- [Part 1: Turning custom domains on](#part-1-turning-custom-domains-on) is for whoever runs a Seed Bible deployment. It's done once.
- [Part 2: Giving a branding its own domain](#part-2-giving-a-branding-its-own-domain) is for a branding's Managers. It's done once per branding, and takes about ten minutes plus however long DNS takes.

[Troubleshooting](#troubleshooting) and [How it works](#how-it-works) come after.

## Who does what

Three parties are involved, and it helps to know which does what:

| Who                                 | What they do                                                                                                                               |
| ----------------------------------- | ------------------------------------------------------------------------------------------------------------------------------------------ |
| **CasualOS** (`auth.seedbible.org`) | Keeps the list of domains, decides which team owns each one, and checks the domain's DNS every day to confirm that team still controls it. |
| **The Seed Bible host server**      | Answers visitors to a branded domain: it asks CasualOS which branding the domain belongs to and serves Seed Bible with that branding.      |
| **The branding's Managers**         | Choose the domain and add two DNS records where it is managed, such as Cloudflare or GoDaddy.                                              |

The host server never adds or changes domains itself. The Managers' own signed-in session does that, through the branding editor or an AI agent.

---

## Part 1: Turning custom domains on

Do these steps once per deployment, in this order. Until step 2 is done, the host server behaves exactly as before and the editor offers no Domain screen.

### 1. Give branding teams a CasualOS plan that includes domains

Every shared Custom Branding belongs to a CasualOS **studio** (its team). CasualOS only accepts a domain from a studio whose subscription plan includes **comId features**. In CasualOS's subscription configuration, that's the plan's `comId` feature group:

```json
"comId": {
    "allowed": true,
    "maxDomains": 1
}
```

- `allowed: true` lets the studio add domains. Seed Bible also gives the studio a comId, which is always its own studio ID; nobody chooses or sees it.
- `maxDomains` caps how many domains the studio can have. Leave it out for no limit. A branding uses one domain, so `1` is enough for a team with one branding.

Without such a plan, Managers see "This Custom Branding's plan doesn't include its own domain yet. Contact us to add it." when they try to add a domain.

### 2. Configure the host server

Set these on the host server (`server/index.ts`, deployed with the `Dockerfile`). The full table is in [`server/README.md`](../server/README.md#custom-domains).

| Variable               | Example                           | What it's for                                                                                                                                         |
| ---------------------- | --------------------------------- | ----------------------------------------------------------------------------------------------------------------------------------------------------- |
| `PRIMARY_HOSTS`        | `seedbible.org,www.seedbible.org` | The host names that are Seed Bible itself. Any other host is treated as a possible branded domain. **Custom domains are off until this is set.**      |
| `CUSTOM_DOMAIN_TARGET` | `domains.seedbible.org`           | The host name branded domains point their CNAME record at. The editor tells Managers to use it. **The Domain screen stays hidden until this is set.** |
| `PUBLIC_ORIGIN`        | `https://seedbible.org`           | Where a branded domain sends visitors for things it doesn't serve, such as creating a new Custom Branding. Defaults to `https://seedbible.org`.       |
| `RECORDS_ENDPOINT`     | `https://auth.seedbible.org`      | The CasualOS server that owns the domains. Defaults to `https://auth.seedbible.org`.                                                                  |

Make `CUSTOM_DOMAIN_TARGET` a name you control and won't need to change. Every branding's DNS points at it, so changing it later means every Manager has to edit their CNAME record.

### 3. Point the target name at your HTTPS proxy

Add a DNS record for `CUSTOM_DOMAIN_TARGET` itself (`domains.seedbible.org` in the example) that reaches the HTTPS proxy in front of the host server: an `A`/`AAAA` record with its IP address, or a `CNAME` to its load balancer.

### 4. Put an HTTPS proxy with on-demand certificates in front

Each branded domain needs its own HTTPS certificate, and new domains appear whenever a Manager adds one. So the proxy has to get certificates **on demand**, the first time a domain is visited. [Caddy](https://caddyserver.com/docs/automatic-https#on-demand-tls) does this.

Point the proxy's permission check at the host server's `/api/tls-allowed` endpoint. It answers `200` only for `PRIMARY_HOSTS` and for domains CasualOS has verified for a branding, and `404` for anything else. Without this check, anyone could point a domain at your server and make the proxy request certificates for it.

```caddy
{
    on_demand_tls {
        ask http://seed-bible-host:3002/api/tls-allowed
    }
}
https:// {
    tls {
        on_demand
    }
    reverse_proxy seed-bible-host:3002
}
```

Keep sending `seedbible.org` itself through the same proxy, or through whatever serves it today; `/api/tls-allowed` allows it either way.

### 5. Let the asset CDN answer branded domains

The app loads its scripts, styles and fonts from the asset CDN (`ASSET_BASE_URL`, such as `assets.seedbible.org`). Browsers only let a page use those files if the CDN's response says that page's site is allowed (CORS). If the CDN only allows `seedbible.org`, a branded domain loads a blank or unstyled page, and the browser console shows CORS errors.

Branded domains can be any name, so the CDN should allow every origin. The files are public, so this exposes nothing new. On AWS CloudFront, attach AWS's managed **SimpleCORS** response headers policy to the asset distribution's behaviors. In Terraform:

```hcl
data "aws_cloudfront_response_headers_policy" "simple_cors" {
  name = "Managed-SimpleCORS"
}

resource "aws_cloudfront_distribution" "assets" {
  # ...
  default_cache_behavior {
    # ...
    response_headers_policy_id = data.aws_cloudfront_response_headers_policy.simple_cors.id
  }
}
```

CloudFront caches a response separately for each `Origin`, so clear what it already cached once the policy is in place:

```bash
aws cloudfront create-invalidation --distribution-id <ID> --paths "/*"
```

To confirm it worked, ask for any asset as a branded domain would. The answer should include `access-control-allow-origin`:

```bash
curl -sI -H "Origin: https://bible.example.org" https://assets.seedbible.org/<any asset path> | grep -i access-control
```

The other services a branded domain calls already allow it:

- Bible text: on a branded domain the app always reads from the Free Use Bible API (`bible.helloao.org`), which allows any site. Four translations only the private API has (AMP, NASB2020, NASB95, NBLA) aren't available there; the editor marks them "Not on custom domain".
- Sign-in (`auth.seedbible.org`): allows verified domains.
- Uploaded files, search and images: allow any site.

### 6. Let AI agents add domains (optional)

The Seed Bible MCP server (`workers/seed-bible-mcp`) lets AI agents manage a branding's domain. It needs the same target name: set the GitHub repository variable `CUSTOM_DOMAIN_TARGET` to the value from step 2, and the deploy passes it to the worker. Without it, agents can look at and check domains, but not add them. See the [MCP server's README](../workers/seed-bible-mcp/README.md).

### 7. Check it works

1. **The certificate check refuses unknown names:**

   ```bash
   curl -s -o /dev/null -w "%{http_code}\n" "http://seed-bible-host:3002/api/tls-allowed?domain=not-a-branding.example"
   ```

   This should print `404`. With your own host (`?domain=seedbible.org`) it should print `200`.

2. **The editor offers the Domain screen:** sign in on Seed Bible's own site as a Manager of a shared branding and open its editor. A **Domain** section should be listed.

3. **A real domain goes live:** follow [Part 2](#part-2-giving-a-branding-its-own-domain) with a test domain. Opening it should show Seed Bible with the branding's name in the browser tab, and no CORS errors in the console.

To try a branded domain on your own computer without CasualOS, see "To try a branded domain locally" in [`server/README.md`](../server/README.md#custom-domains).

---

## Part 2: Giving a branding its own domain

### Before you start

You need:

- **A shared Custom Branding.** A domain belongs to the team that manages the branding, not to one person's account. If the branding is only yours, open its editor, go to **People**, and share it.
- **To be one of its Managers.** Editors can't set up a domain.
- **A domain you own,** and access to where its DNS is managed. That's usually the company you bought it from (GoDaddy, Namecheap, Squarespace…) or a DNS service like Cloudflare.
- **A plan that includes a domain.** If the Domain screen says the plan doesn't include one, contact the Seed Bible team.

Pick a name **under** your domain, such as `bible.gracechurch.org`, rather than `gracechurch.org` itself. Your main website keeps working as it is. Also, most DNS providers can't point a whole domain (`gracechurch.org`) somewhere else; Cloudflare can, through what it calls "CNAME flattening".

### 1. Add the domain

1. On Seed Bible's own site (seedbible.org), open **Your content**, choose the branding, and open its editor.
2. Select **Domain**.
3. Type the domain, such as `bible.gracechurch.org`, and select **Add domain**.

The screen now shows **Waiting for DNS** and two records to add.

### 2. Add the two DNS records

At your DNS provider, add both records exactly as the screen shows them. Each one has a copy button.

| Type      | What it does                                                                                                                        |
| --------- | ----------------------------------------------------------------------------------------------------------------------------------- |
| **TXT**   | Proves your team owns the domain. Its name starts with `_casualos-verification.` and its value is a code made for this domain.      |
| **CNAME** | Sends visitors to Seed Bible. Its name is your domain, and its value is Seed Bible's target name (such as `domains.seedbible.org`). |

Things to watch for:

- **Many providers add your domain to the name for you.** If yours does, enter only the part before it: `_casualos-verification.bible` rather than `_casualos-verification.bible.gracechurch.org`, and `bible` rather than `bible.gracechurch.org`. Otherwise you end up with `bible.gracechurch.org.gracechurch.org`.
- **Cloudflare:** set the CNAME record to **DNS only** (grey cloud), not proxied.
- **AWS Route 53:** put the TXT value inside double quotes.

For step-by-step help, choose your provider (Cloudflare, AWS Route 53, Namecheap, GoDaddy, Wix or Squarespace) under **Step-by-step help for your DNS provider** on the Domain screen.

**Keep both records in place for as long as you use the domain.** CasualOS checks the TXT record every day.

### 3. Check

Back on the Domain screen, select **Check now**.

- If it says **Live**, you're done. Open the address to see your branding.
- If it says "We couldn't find the TXT record yet", wait and try again. New records usually show up within a few minutes, but can take a few hours. If it still fails after a few hours, see [Troubleshooting](#troubleshooting).

The first visit to a newly live domain can take a few seconds longer while its HTTPS certificate is issued.

### What changes once it's live

- **Sharing the branding shares the domain.** The branding's share link becomes `https://bible.gracechurch.org/`. Old `?customization=` links keep working.
- **People sign in with separate accounts there.** A branded domain has its own sign-in, so someone's seedbible.org account, notes and highlights don't carry over automatically.
- **Four translations aren't available there:** AMP, NASB2020, NASB95 and NBLA. If one of them is the branding's default translation, choose another; the editor warns about this.
- **Creating a new Custom Branding** from the branded domain takes people to seedbible.org.
- **People can install it as its own app.** "Add to Home Screen" or "Install app" on the domain installs it under the branding's name, with icons made from the branding's logo. When you set the logo, Seed Bible makes the square icons each phone and computer needs from it, whatever its shape, and saves them with the branding's other files: it centres the logo and puts it on the logo's own background colour, or on white (dark for a white logo). A square logo or a photo works best; a very wide logo comes out small. A logo set before this existed gets its icons the next time the branding is saved in the editor. An app someone already installed may keep its old icon for a while after the logo changes.

### Changing or removing the domain

On the Domain screen, select **Remove domain**. A live domain stops showing the branding right away. You can then add a different one. Afterwards you can delete the two DNS records at your provider.

### Using an AI agent instead

If you've connected an AI assistant to Seed Bible's MCP server for your account (`https://mcp.seedbible.io/account/mcp`), it can do all of this for you with three tools:

- `getCustomBrandingDomain`: shows whether the branding has a domain, whether it's live, and the DNS records to add.
- `setCustomBrandingDomain`: adds, replaces or removes the domain.
- `checkCustomBrandingDomain`: checks the DNS records now.

For example: _"Set up bible.gracechurch.org for my Grace Church branding and tell me which DNS records to add."_ The same rules apply as in the editor: Managers of a shared branding only.

---

## Troubleshooting

| What you see                                                       | What it means, and what to do                                                                                                                                                                                                                                      |
| ------------------------------------------------------------------ | ------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------------ |
| No **Domain** section in the editor                                | You're not a Manager, or this deployment hasn't set `CUSTOM_DOMAIN_TARGET` ([Part 1, step 2](#2-configure-the-host-server)). An unshared branding shows the section, asking you to share it first.                                                                 |
| "This Custom Branding's plan doesn't include its own domain yet"   | The branding's team needs a plan with comId features ([Part 1, step 1](#1-give-branding-teams-a-casualos-plan-that-includes-domains)).                                                                                                                             |
| "This Custom Branding's plan doesn't allow any more domains"       | The team has reached its plan's `maxDomains`. Remove a domain it doesn't use, or raise the limit.                                                                                                                                                                  |
| "That domain is already in use somewhere else"                     | Another team already verified this domain. If it's yours, ask them to remove it.                                                                                                                                                                                   |
| "We couldn't find the TXT record yet" for hours                    | Look the record up yourself: `dig TXT _casualos-verification.bible.gracechurch.org +short` should print the value from the screen. If it prints nothing, check for a doubled domain in the name (see [step 2](#2-add-the-two-dns-records)) or a typo in the value. |
| "The TXT record for this domain wasn't saved"                      | The record's code is only given out once, and the saved copy was lost. Select **Remove domain**, then add the domain again to get a new TXT record.                                                                                                                |
| "The last N daily checks couldn't find the TXT record"             | The TXT record was removed or changed. Put it back, then select **Check now**. After 3 failed checks in a row, CasualOS stops serving the domain, and visitors see "This site isn't set up" until the record is back and checked again.                            |
| The domain shows "This site isn't set up"                          | CasualOS doesn't have the domain as verified for a branding. Check the Domain screen says **Live**. Right after it goes live, allow up to a minute for the host server's cache.                                                                                    |
| The browser warns about the certificate, or the connection fails   | The CNAME record doesn't reach Seed Bible yet (check `dig CNAME bible.gracechurch.org +short` prints the target name), or, for operators, the proxy's on-demand TLS isn't set up ([Part 1, step 4](#4-put-an-https-proxy-with-on-demand-certificates-in-front)).   |
| The page is blank or unstyled, with CORS errors in the console     | For operators: the asset CDN doesn't allow the domain ([Part 1, step 5](#5-let-the-asset-cdn-answer-branded-domains)).                                                                                                                                             |
| The Cloudflare-proxied CNAME (orange cloud) leads to an error page | Set the CNAME record to **DNS only**. Cloudflare's proxy would otherwise get in the way of Seed Bible's certificate.                                                                                                                                               |

---

## How it works

For developers and operators who want the details.

**Setting a domain up.** The editor's Domain screen, or the MCP tools, call CasualOS with the Manager's own session:

1. `addCustomDomain` for the branding's studio. CasualOS answers with a TXT record and a CNAME record pointing at CasualOS itself. Seed Bible shows the TXT record as given, but swaps the CNAME's value for `CUSTOM_DOMAIN_TARGET`, so visitors reach Seed Bible's host server rather than CasualOS.
2. `updateCustomDomainAppConfig`, which stores `{ "customization": "<studioId>.<customizationId>" }` on the domain. This public setting is how the host server knows which branding to show.
3. CasualOS only gives out the records once, so a copy is saved in a private record in the studio (address `customDomainSetup_<customizationId>`), where the branding's other Managers can see it later.
4. If the studio has no comId yet, it's given one equal to its studio ID.

`verifyCustomDomain` ("Check now") asks CasualOS to look for the TXT record immediately rather than waiting for its daily check. Once the domain is verified, the domain name is also saved on the branding itself (`customDomain`), which its share link uses.

The rules for all of this live in one place, `packages/seed-bible/seed-bible/managers/customDomainSetup.ts`, used by both the editor (`CustomDomainManager.tsx`) and the MCP server (`workers/seed-bible-mcp/src/domain-tools.ts`).

**Serving a visitor.** When a request arrives for a host that isn't in `PRIMARY_HOSTS`, the host server asks CasualOS (`GET /api/v2/domains?hostname=`) whether it's a verified domain. It then reads the domain's `appConfig` and renders Seed Bible with that branding. It refuses an `appConfig` naming a branding kept outside the domain's own studio, so one team can't put another team's branding on its domain. Answers are cached for a minute (`CUSTOM_DOMAIN_CACHE_TTL_MS`), and a known domain keeps being served while CasualOS is down. The server code is in `server/customDomains.ts`; its configuration and HTTPS setup are described in [`server/README.md`](../server/README.md#custom-domains).

**Installing it as an app.** A branded domain serves its own web app manifest (`/manifest.webmanifest`), named after the branding and listing the branding's app icons: 192px and 512px icons, and maskable versions of each for Android. There's also a 180px home-screen icon for iOS, which the page uses along with the 192px icon as its favicon. The icons are made once, when the logo is set. The editor (`CustomizationsManager.tsx`) or the MCP tool `setCustomBrandingLogo` sends the logo's address to the host server (`POST /api/branding-icons`, in `server/brandingIcons.ts`). The server draws the PNGs with the `sharp` image library and sends them back without keeping anything. The caller then uploads them into the branding's record and saves their addresses on the branding as `appIcons`, along with the logo they were made from. Icons made from an earlier logo are ignored. The editor saves first and makes the icons afterwards, then saves them with a second write, so a slow server never holds up a save. It also makes icons after any save of a branding whose logo has none, which covers logos set before this existed. If icons can't be made, the logo is saved anyway, and the manifest keeps Seed Bible's own icons so the domain can still be installed. A busy server or a lost connection is tried again on the next save; a logo the server can't use isn't tried again until the page is reloaded. The server only downloads logos from the hosts in `BRANDING_LOGO_HOSTS` (by default CasualOS's S3 file storage), over `https`, only from public addresses, without following redirects, up to 5 MB, and draws two at a time, turning away requests beyond a short queue.
