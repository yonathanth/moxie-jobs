-- Gursha Jobs: payment stats. READ ONLY (runs inside a read-only transaction).
-- Run on the VPS:  psql "<DATABASE_URL without ?params>" -f payment-stats.sql > payment-stats.txt
-- Times are Addis Ababa. "Real" payments = not admin grants.

\pset footer off
\pset null '-'
BEGIN READ ONLY;
SET LOCAL TIME ZONE 'Africa/Addis_Ababa';

-- Prisma stores UTC without a zone; (col AT TIME ZONE 'UTC') makes it a real timestamp, shown in Addis time.
-- Subqueries live in psql variables because a read-only transaction can't create temp views.
\set pay '(SELECT p.*, (p."createdAt" AT TIME ZONE ''UTC'') AS created, (p."paidAt" AT TIME ZONE ''UTC'') AS paid_at, CASE WHEN p.plan LIKE ''cv_%'' THEN ''cv_pack'' ELSE ''plan'' END AS product FROM "Payment" p WHERE p.provider <> ''admin'')'
\set usr '(SELECT u.*, (u."createdAt" AT TIME ZONE ''UTC'') AS joined FROM "User" u)'

\echo
\echo '== 1. Overview'
SELECT
  (SELECT count(*) FROM :usr usr) AS users,
  (SELECT count(*) FROM :usr usr WHERE "onboardedAt" IS NOT NULL) AS onboarded,
  (SELECT count(DISTINCT "userId") FROM :pay pay) AS tried_to_pay,
  (SELECT count(DISTINCT "userId") FROM :pay pay WHERE status = 'paid') AS paying_users,
  (SELECT round(100.0 * count(DISTINCT "userId") FILTER (WHERE status = 'paid') / NULLIF((SELECT count(*) FROM :usr usr), 0), 2) FROM :pay pay) AS user_to_payer_pct,
  (SELECT sum(amount) FROM :pay pay WHERE status = 'paid') AS revenue_etb,
  (SELECT count(*) FROM :usr usr WHERE plan <> 'free' AND ("planExpiresAt" IS NULL OR "planExpiresAt" > now() AT TIME ZONE 'UTC')) AS on_paid_plan_now,
  (SELECT min(paid_at)::date FROM :pay pay WHERE status = 'paid') AS first_paid_day;

\echo
\echo '== 2. All payment rows by provider / status (incl. admin grants)'
SELECT provider, status, count(*) AS n, sum(amount) AS etb FROM "Payment" GROUP BY 1, 2 ORDER BY 1, 3 DESC;

\echo
\echo '== 3. Product mix: what people try to buy vs what goes through'
SELECT plan, period, count(*) AS attempts, count(*) FILTER (WHERE status = 'paid') AS paid,
       round(100.0 * count(*) FILTER (WHERE status = 'paid') / count(*), 1) AS success_pct,
       count(DISTINCT "userId") AS users, count(DISTINCT "userId") FILTER (WHERE status = 'paid') AS paying_users,
       sum(amount) FILTER (WHERE status = 'paid') AS revenue_etb
FROM :pay pay GROUP BY 1, 2 ORDER BY paid DESC, attempts DESC;

\echo
\echo '== 4. Wallet / method'
SELECT coalesce("paymentVia", '?') AS via, count(*) AS attempts, count(*) FILTER (WHERE status = 'paid') AS paid,
       round(100.0 * count(*) FILTER (WHERE status = 'paid') / count(*), 1) AS success_pct,
       sum(amount) FILTER (WHERE status = 'paid') AS revenue_etb
FROM :pay pay GROUP BY 1 ORDER BY 2 DESC;

\echo
\echo '== 5. Why payments did not go through (top 15)'
SELECT status, left(coalesce(error, '(no error saved)'), 90) AS error, count(*) AS n
FROM :pay pay WHERE status <> 'paid' GROUP BY 1, 2 ORDER BY 3 DESC LIMIT 15;

\echo
\echo '== 6. Joined -> FIRST PAID payment (paying users)'
WITH f AS (
  SELECT u.id, u.joined, min(p.paid_at) AS first_paid
  FROM :usr u JOIN :pay p ON p."userId" = u.id AND p.status = 'paid' GROUP BY 1, 2
), d AS (SELECT first_paid - joined AS gap FROM f)
SELECT CASE WHEN gap < interval '10 min' THEN '1  < 10 min'
            WHEN gap < interval '1 hour' THEN '2  10-60 min'
            WHEN gap < interval '1 day' THEN '3  1-24 h'
            WHEN gap < interval '3 days' THEN '4  1-3 days'
            WHEN gap < interval '7 days' THEN '5  3-7 days'
            WHEN gap < interval '30 days' THEN '6  7-30 days'
            ELSE '7  30+ days' END AS joined_to_paid,
       count(*) AS payers, round(100.0 * count(*) / sum(count(*)) OVER (), 1) AS pct
FROM d GROUP BY 1 ORDER BY 1;

\echo
\echo '== 6b. Same, as percentiles (hours). Row 2 = only people who joined after payments went live'
WITH live AS (SELECT min(paid_at) AS t FROM :pay pay WHERE status = 'paid'),
f AS (
  SELECT u.joined, min(p.paid_at) AS first_paid
  FROM :usr u JOIN :pay p ON p."userId" = u.id AND p.status = 'paid' GROUP BY u.id, u.joined
)
SELECT 'all payers' AS who, count(*) AS n,
       round((percentile_cont(0.25) WITHIN GROUP (ORDER BY extract(epoch FROM first_paid - joined)) / 3600)::numeric, 1) AS p25_h,
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_paid - joined)) / 3600)::numeric, 1) AS median_h,
       round((percentile_cont(0.75) WITHIN GROUP (ORDER BY extract(epoch FROM first_paid - joined)) / 3600)::numeric, 1) AS p75_h
FROM f
UNION ALL
SELECT 'joined after launch', count(*),
       round((percentile_cont(0.25) WITHIN GROUP (ORDER BY extract(epoch FROM first_paid - joined)) / 3600)::numeric, 1),
       round((percentile_cont(0.5) WITHIN GROUP (ORDER BY extract(epoch FROM first_paid - joined)) / 3600)::numeric, 1),
       round((percentile_cont(0.75) WITHIN GROUP (ORDER BY extract(epoch FROM first_paid - joined)) / 3600)::numeric, 1)
FROM f, live WHERE f.joined >= live.t;

\echo
\echo '== 7. Joined -> FIRST CHECKOUT attempt, and whether that first attempt was paid'
WITH a AS (
  SELECT DISTINCT ON (p."userId") p."userId", p.created, p.status, u.joined
  FROM :pay p JOIN :usr u ON u.id = p."userId" ORDER BY p."userId", p.created
)
SELECT CASE WHEN created - joined < interval '10 min' THEN '1  < 10 min'
            WHEN created - joined < interval '1 hour' THEN '2  10-60 min'
            WHEN created - joined < interval '1 day' THEN '3  1-24 h'
            WHEN created - joined < interval '7 days' THEN '4  1-7 days'
            ELSE '5  7+ days' END AS joined_to_first_try,
       count(*) AS users, count(*) FILTER (WHERE status = 'paid') AS first_try_paid,
       round(100.0 * count(*) FILTER (WHERE status = 'paid') / count(*), 1) AS first_try_success_pct
FROM a GROUP BY 1 ORDER BY 1;

\echo
\echo '== 8. Attempts per user before they paid (or gave up)'
WITH u AS (
  SELECT "userId", count(*) AS attempts, bool_or(status = 'paid') AS ever_paid FROM :pay pay GROUP BY 1
)
SELECT least(attempts, 6) AS attempts_6plus, count(*) FILTER (WHERE ever_paid) AS paid_users,
       count(*) FILTER (WHERE NOT ever_paid) AS never_paid_users
FROM u GROUP BY 1 ORDER BY 1;

\echo
\echo '== 9. Weekly join cohorts (week starting Monday)'
WITH payer AS (
  SELECT "userId", min(paid_at) AS first_paid, sum(amount) AS etb FROM :pay pay WHERE status = 'paid' GROUP BY 1
)
SELECT date_trunc('week', u.joined)::date AS week, count(*) AS joined,
       count(*) FILTER (WHERE u."onboardedAt" IS NOT NULL) AS onboarded,
       count(pr."userId") AS payers,
       round(100.0 * count(pr."userId") / count(*), 2) AS conv_pct,
       count(*) FILTER (WHERE pr.first_paid - u.joined < interval '1 day') AS paid_day1,
       count(*) FILTER (WHERE pr.first_paid - u.joined < interval '7 days') AS paid_week1,
       coalesce(sum(pr.etb), 0) AS revenue_etb
FROM :usr u LEFT JOIN payer pr ON pr."userId" = u.id GROUP BY 1 ORDER BY 1;

\echo
\echo '== 10. Last 30 days, per day'
SELECT d::date AS day,
       (SELECT count(*) FROM :usr usr WHERE joined::date = d::date) AS new_users,
       (SELECT count(*) FROM :pay pay WHERE created::date = d::date) AS attempts,
       (SELECT count(*) FROM :pay pay WHERE status = 'paid' AND paid_at::date = d::date) AS paid,
       (SELECT coalesce(sum(amount), 0) FROM :pay pay WHERE status = 'paid' AND paid_at::date = d::date) AS revenue_etb
FROM generate_series(now()::date - 29, now()::date, interval '1 day') d ORDER BY 1;

\echo
\echo '== 11. When people pay: hour of day (Addis)'
SELECT extract(hour FROM created)::int AS hour, count(*) AS attempts, count(*) FILTER (WHERE status = 'paid') AS paid
FROM :pay pay GROUP BY 1 ORDER BY 1;

\echo
\echo '== 11b. Day of week'
SELECT to_char(created, 'ID Dy') AS weekday, count(*) AS attempts, count(*) FILTER (WHERE status = 'paid') AS paid
FROM :pay pay GROUP BY 1 ORDER BY 1;

\echo
\echo '== 12. Repeat buying: paid payments per paying user, by product'
SELECT product, n_paid, count(*) AS users FROM (
  SELECT "userId", product, count(*) AS n_paid FROM :pay pay WHERE status = 'paid' GROUP BY 1, 2
) x GROUP BY 1, 2 ORDER BY 1, 2;

\echo
\echo '== 13. Likely trigger of each checkout (INFERRED: the app does not save which paywall opened it yet)'
WITH t AS (
  SELECT p.id, p.status, p.amount, p.product,
    CASE
      WHEN p.product = 'plan' AND EXISTS (SELECT 1 FROM :pay q WHERE q."userId" = p."userId" AND q.product = 'plan' AND q.status = 'paid' AND q.paid_at < p.created)
        THEN 'renewal / re-buy (had a paid plan before)'
      WHEN p.product = 'cv_pack' AND EXISTS (SELECT 1 FROM "CvDocument" c WHERE c."userId" = p."userId" AND c.charge = 'locked'
             AND (c."createdAt" AT TIME ZONE 'UTC') BETWEEN p.created - interval '2 hours' AND p.created)
        THEN 'CV: locked CV made in last 2 h'
      WHEN p.product = 'cv_pack' THEN 'CV: pack (other)'
      WHEN EXISTS (SELECT 1 FROM "PromoLog" m WHERE m."userId" = p."userId" AND m.kind <> 'none'
             AND (m."sentAt" AT TIME ZONE 'UTC') BETWEEN p.created - interval '24 hours' AND p.created)
        THEN 'bot promo in last 24 h: ' || (SELECT m.kind FROM "PromoLog" m WHERE m."userId" = p."userId" AND m.kind <> 'none'
             AND (m."sentAt" AT TIME ZONE 'UTC') BETWEEN p.created - interval '24 hours' AND p.created ORDER BY m."sentAt" DESC LIMIT 1)
      WHEN EXISTS (SELECT 1 FROM "UserEvent" e JOIN "Delivery" dl ON dl."userId" = e."userId" AND dl."jobId" = e."jobId" AND dl.status = 'locked'
             WHERE e."userId" = p."userId" AND e.kind = 'job_view'
             AND (e."createdAt" AT TIME ZONE 'UTC') BETWEEN p.created - interval '30 min' AND p.created)
        THEN 'premium job viewed in last 30 min'
      WHEN p.created - u.joined < interval '1 hour' THEN 'first hour (onboarding / welcome / limits)'
      ELSE 'other (feed nudges, limits, Plans page)'
    END AS trigger
  FROM :pay p JOIN :usr u ON u.id = p."userId"
)
SELECT trigger, count(*) AS attempts, count(*) FILTER (WHERE status = 'paid') AS paid,
       round(100.0 * count(*) FILTER (WHERE status = 'paid') / count(*), 1) AS success_pct,
       sum(amount) FILTER (WHERE status = 'paid') AS revenue_etb
FROM t GROUP BY 1 ORDER BY paid DESC, attempts DESC;

\echo
\echo '== 14. Bot promos: sends -> checkout / paid within 24 h'
SELECT m.kind, count(*) AS sent, count(DISTINCT m."userId") AS users,
       count(DISTINCT m."userId") FILTER (WHERE EXISTS (SELECT 1 FROM :pay p WHERE p."userId" = m."userId"
         AND p.created BETWEEN (m."sentAt" AT TIME ZONE 'UTC') AND (m."sentAt" AT TIME ZONE 'UTC') + interval '24 hours')) AS tried_24h,
       count(DISTINCT m."userId") FILTER (WHERE EXISTS (SELECT 1 FROM :pay p WHERE p."userId" = m."userId" AND p.status = 'paid'
         AND p.created BETWEEN (m."sentAt" AT TIME ZONE 'UTC') AND (m."sentAt" AT TIME ZONE 'UTC') + interval '24 hours')) AS paid_24h
FROM "PromoLog" m WHERE m.kind <> 'none' GROUP BY 1 ORDER BY 2 DESC;

\echo
\echo '== 15. Where payers came from (creator link / start param)'
WITH src AS (
  SELECT u.id, u."onboardedAt", coalesce('creator:' || c.code, nullif(split_part(u."startParam", '_', 1), ''), '(direct)') AS source
  FROM "User" u LEFT JOIN "Creator" c ON c.id = u."creatorId"
), rev AS (SELECT "userId", sum(amount) AS etb FROM :pay p WHERE status = 'paid' GROUP BY 1)
SELECT source, count(*) AS users, count(*) FILTER (WHERE "onboardedAt" IS NOT NULL) AS onboarded,
       count(rev."userId") AS payers, round(100.0 * count(rev."userId") / count(*), 2) AS conv_pct,
       coalesce(sum(rev.etb), 0) AS revenue_etb
FROM src LEFT JOIN rev ON rev."userId" = src.id
GROUP BY 1 ORDER BY payers DESC, users DESC LIMIT 25;

\echo
\echo '== 16. Activity before the first payment (payers): app opens and job views'
WITH f AS (SELECT "userId", min(paid_at) AS t FROM :pay pay WHERE status = 'paid' GROUP BY 1)
SELECT round(avg(opens), 1) AS avg_app_opens, percentile_cont(0.5) WITHIN GROUP (ORDER BY opens) AS median_app_opens,
       round(avg(views), 1) AS avg_job_views, percentile_cont(0.5) WITHIN GROUP (ORDER BY views) AS median_job_views
FROM (
  SELECT f."userId",
    (SELECT count(*) FROM "UserEvent" e WHERE e."userId" = f."userId" AND e.kind = 'app_open' AND (e."createdAt" AT TIME ZONE 'UTC') < f.t) AS opens,
    (SELECT count(*) FROM "UserEvent" e WHERE e."userId" = f."userId" AND e.kind = 'job_view' AND (e."createdAt" AT TIME ZONE 'UTC') < f.t) AS views
  FROM f
) x;

ROLLBACK;
