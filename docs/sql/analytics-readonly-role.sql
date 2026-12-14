-- Read-only analytics role for Gursha jobs (moxie-jobs) production DB.
-- Run on the VPS: sudo -u postgres psql -d <db> -v pw="'<strong-password>'" -f analytics-readonly-role.sql
-- Leaves out personal data: names/usernames, CV contents and contact details, payout details, settings.

CREATE ROLE analytics_ro LOGIN PASSWORD :pw
  NOSUPERUSER NOCREATEDB NOCREATEROLE NOINHERIT CONNECTION LIMIT 3;

ALTER ROLE analytics_ro SET default_transaction_read_only = on;
ALTER ROLE analytics_ro SET statement_timeout = '30s';
ALTER ROLE analytics_ro SET idle_in_transaction_session_timeout = '60s';

GRANT CONNECT ON DATABASE :"DBNAME" TO analytics_ro;
GRANT USAGE ON SCHEMA public TO analytics_ro;

-- Every table, then pull back the sensitive ones.
GRANT SELECT ON ALL TABLES IN SCHEMA public TO analytics_ro;
REVOKE SELECT ON "User", "CvDocument", "Creator", "CreatorPayout", "Setting", "_prisma_migrations"
  FROM analytics_ro;

-- User: behaviour columns only (no username, first/last name, cvContact).
GRANT SELECT (id, "telegramId", "languageCode", "isPremiumTg", plan, "planExpiresAt", "alertsPaused",
              "botBlockedAt", "startParam", "creatorId", "onboardedAt", "onboardingNudgedAt",
              "lastSeenAt", "cvNewCredits", "cvTailorCredits", "createdAt", "updatedAt")
  ON "User" TO analytics_ro;

-- CvDocument: metadata only (no content, jobAnalysis, questions, title).
GRANT SELECT (id, "userId", kind, flow, "jobId", "baseCvId", "templateId", charge, "lockedProduct",
              "unlockedAt", "aiPolishUsed", "aiReviewUsed", "deletedAt", "createdAt", "updatedAt")
  ON "CvDocument" TO analytics_ro;

-- Creator: referral attribution only (no name, note, linked account).
GRANT SELECT (id, code, "shareBps", status, "createdAt") ON "Creator" TO analytics_ro;
