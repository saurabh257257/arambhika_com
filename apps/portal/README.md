# Arambhika CRM

Customers only. The web pages show them; changes come from Claude through MCP.

- **List:** search by name, mobile, company, city or anything in the log; filter by state and trader/OEM.
- **Customer page:** details and address at the top, then three tabs: **Invoices**, **Quotes** (with sales orders) and **Log**.
- **Refresh from Zoho** on the list brings in customers, invoices, quotes and sales orders added or changed since the last time, with a percentage while it runs. Nothing is pulled automatically. Contacts without a mobile number are skipped. Deletions in Zoho show after **Refresh from Zoho** on that customer's page. Zoho and Connect Claude are under **Settings**, top right.
- **Sign-ins:** existing accounts keep working; there is no page for adding people or resetting passwords. **Zoho** (admin): connect Zoho Books. **Connect Claude:** the connector address.

## Zoho Books

The CRM reads Zoho Books itself (read-only). The admin creates a *Server-based Application* at api-console.zoho.in with the redirect
address shown on the Zoho page, types the client id and secret there, and approves once. **Refresh from Zoho** (on a customer page,
or the `refresh_from_zoho` tool) finds the contact by mobile number and replaces that customer's address, company, email, GST number,
invoices, quotes and sales orders with what Zoho has. If any part fails, nothing is changed. Set `ZOHO_DC` if the account is not on `in`.

## MCP

One address for everyone, `https://<CRM address>/mcp`. In Claude: Settings, Connectors, Add custom connector; a sign-in page asks for the
CRM username and password, so every entry carries the person's name. There are no keys or personal addresses.

Tools: `who_am_i`, `search_customers`, `get_customer`, `refresh_from_zoho`, `add_customer`, `update_customer`, `save_customer_contact`,
`add_log`, `follow_ups`. There is no delete tool.

## Storage, running, deploying

SQLite in `DATA_DIR/portal.db` (it also holds the Zoho keys, so treat backups as secret). The first start on a database from the fuller
portal permanently deletes suppliers, items, the Uploads folder, member baskets and old connection keys.

```
npm ci
ADMIN_PASSWORD=choose-one SESSION_SECRET=any-long-text npm start     # http://localhost:4200
npm test
```

Deployed to the dev droplet only, by `.github/workflows/portal-dev.yml` and `scripts/deploy-portal.sh`.
