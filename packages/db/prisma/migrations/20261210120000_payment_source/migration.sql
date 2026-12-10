-- Which paywall / screen started a checkout, and which paywall was shown (UserEvent kind "paywall_view").
ALTER TABLE "Payment" ADD COLUMN "source" TEXT;
ALTER TABLE "UserEvent" ADD COLUMN "ref" TEXT;
