# TradersPulse admin center setup

The owner admin is part of the existing TradePulse app/deployment at `/admin`; it is not a separate app or deployment. The route requires a signed-in Deriv account and the server-side owner allowlist.

## Deployment requirements

1. Apply `supabase/migrations/20261012_traderspulse_admin_tabs.sql` to the existing Supabase project. The admin persists global navigation in `studio_platform_settings.enabled_tabs`; an active managed site uses its existing `managed_sites.enabled_tabs` column.
2. In the existing deployment environment, set `TRADERSPULSE_ADMIN_LOGINID` to the owner's Deriv login ID. The server checks each submitted Deriv token against this value before it reads or changes settings or returns a markup report.
3. Ensure the existing server environment has `AI_LIMIT_SUPABASE_URL` and `AI_LIMIT_SUPABASE_SERVICE_ROLE_KEY` for the admin API, and `NEXT_PUBLIC_DERIV_APP_ID` for Deriv authorization. Keep the service-role key server-only.
4. In the Deriv developer dashboard, allow the registered OAuth app to request `application_read`. The TradePulse OAuth flow now requests `trade application_read`; the scope must also be enabled for that registered app. The owner must sign in again to grant it.
5. Deploy through the existing TradePulse deployment. No standalone admin hosting is required.

## Deriv report semantics

The admin calls Deriv's documented `GET https://api.derivws.com/applications/v1/markup-statistics` endpoint from the server. It shows the returned markup, distinct client counts, contract counts and per-application aggregates. The report uses Deriv's `application_read` scope, covers at most six months, and Deriv notes that its latest hour of activity is excluded. The endpoint does not return individual trader identities or transaction-level commission rows, so the dashboard deliberately displays aggregate audience counts instead of inventing trader records.

The UI shows 2.5% as the requested target only—not as a verified live setting. Current TradePulse trade code forwards `app_markup_percentage` only when a trade option already supplies it; this repository does not currently set that field. Do not treat the target percentage as applied or infer commission from stakes. Deriv's report is authoritative for commission actually attributed to the registered apps.

Official references:

- [Markup Statistics](https://developers.deriv.com/docs/partners/markup-statistics/)
- [OAuth 2.0 and scopes](https://developers.deriv.com/docs/intro/oauth/)
- [Markup commission](https://developers.deriv.com/docs/intro/markup/)
