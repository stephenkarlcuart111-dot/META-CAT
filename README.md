# META CAT Investor Hub

Upload all of these to the same Vercel project, keeping the folder layout:

- index.html   (your site, with the mobile button fix and an "Investor Hub" menu link)
- hub.html     (the 7 tools)
- api/scan.js  (optional: native CORE history and source-code verification)

Keep your other existing files (assets etc.).

## Optional Core Scan key
1. Create an account on https://scan.coredao.org and generate an API key.
2. Vercel > Project > Settings > Environment Variables: CORESCAN_API_KEY = your key.
3. Redeploy. Never paste the key into an HTML file.

## Data sources
CORE public RPCs (chain ID 1116), Memeko API (through your existing proxy), GeckoTerminal, Core Scan.

## Limits
- Not yet tested against live CORE; only against test fixtures.
- Alerts run only while the page is open.
- Holder analytics is partial for tokens older than the chosen scan depth.
- P&L auto-import covers Memeko trades only; other tokens use the manual calculator.
- Safety scan checks common code signatures. It is not an audit and does not simulate a sell.
