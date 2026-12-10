-- Gursha Jobs: paywall funnel (views -> checkouts -> paid) per paywall. READ ONLY.
-- Needs migration 20261210120000_payment_source; data starts from that deploy.
-- Run: psql "<DATABASE_URL without ?params>" -f paywall-funnel.sql

\pset footer off
\pset null '-'
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'Africa/Addis_Ababa';

\echo
\echo '== Paywall views -> checkouts -> paid, by source'
WITH views AS (
  SELECT 'paywall:' || ref AS source, count(*) AS views, count(DISTINCT "userId") AS viewers
  FROM "UserEvent" WHERE kind = 'paywall_view' GROUP BY 1
), pays AS (
  SELECT coalesce(source, '(before tracking)') AS source, count(*) AS checkouts, count(DISTINCT "userId") AS checkout_users,
         count(*) FILTER (WHERE status = 'paid') AS paid, count(DISTINCT "userId") FILTER (WHERE status = 'paid') AS paying_users,
         sum(amount) FILTER (WHERE status = 'paid') AS revenue_etb
  FROM "Payment" WHERE provider <> 'admin' GROUP BY 1
)
SELECT coalesce(v.source, p.source) AS source, v.views, v.viewers, p.checkouts, p.checkout_users, p.paid, p.paying_users,
       round(100.0 * p.paying_users / NULLIF(v.viewers, 0), 1) AS viewer_to_payer_pct,
       round(100.0 * p.paid / NULLIF(p.checkouts, 0), 1) AS checkout_success_pct,
       p.revenue_etb
FROM views v FULL JOIN pays p ON p.source = v.source
ORDER BY p.revenue_etb DESC NULLS LAST, v.views DESC NULLS LAST;

\echo
\echo '== Per day, last 14 days'
SELECT ((e."createdAt" AT TIME ZONE 'UTC'))::date AS day, e.ref AS reason, count(*) AS views
FROM "UserEvent" e
WHERE e.kind = 'paywall_view' AND e."createdAt" > (now() AT TIME ZONE 'UTC') - interval '14 days'
GROUP BY 1, 2 ORDER BY 1 DESC, 3 DESC;

ROLLBACK;
