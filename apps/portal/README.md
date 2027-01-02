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
`add_log`, `follow_ups`. No tool deletes anything about customers.

The `admin` sign-in (password from the server settings) works on the website and in Claude.

## Battery Planner

A second tab. On the page you can switch a battery active or inactive, move it up or down, and filter by status; otherwise it only shows things; batteries, parts, supplier quotes and item notes are added through Claude with
`save_battery`, `save_part`, `link_sku`, `save_purchaser`, `save_quote`, `save_item_details`; read with `get_battery`, `item_history`,
`order_plan`, `trading_stock`; and `remove_planner_entry` removes a battery, part or quote. **Refresh from Zoho** (or `planner_refresh`)
reads items, stock and purchase bills. Bills only supply a cost price where Zoho has none; suppliers are never read from Zoho. Bills need the `ZohoBooks.bills.READ` scope: Settings, Zoho Books, **Approve again**.

- A **sale MOQ** comes from a Zoho item custom field called `Sale MOQ` (`cf_sale_moq`) if there is one, else from `save_item_details`.
- Premium and general are separate slots on a part. A part with material options gets a 10% buffer in the order plan.
- Categories and collections are read from Zoho Commerce on each refresh; a battery is linked to a collection on its card. MOQ and cost come from Zoho Books.

**Download** (top right) gives customers or the planner as CSV. Any signed-in member can see the planner, including purchase prices, and download both.

## Daily snapshots

At 11:55 PM India time the planner is read from Zoho, and at 11:59 PM the customers and the planner are kept as that day's snapshot. Choose a day top right to see it, read only. If the server is not running at that time, that day has no snapshot.

## Storage, running, deploying

SQLite in `DATA_DIR/portal.db` (it also holds the Zoho keys, so treat backups as secret). The first start on a database from the fuller
portal permanently deletes suppliers, items, the Uploads folder, member baskets and old connection keys.

```
npm ci
ADMIN_PASSWORD=choose-one SESSION_SECRET=any-long-text npm start     # http://localhost:4200
npm test
```

Deployed to the dev droplet only, by `.github/workflows/portal-dev.yml` and `scripts/deploy-portal.sh`.
