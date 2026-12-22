-- AlterTable
ALTER TABLE "FeedbackRequest" ADD COLUMN     "allowClose" BOOLEAN NOT NULL DEFAULT true,
ADD COLUMN     "allowOther" BOOLEAN NOT NULL DEFAULT false,
ADD COLUMN     "kind" TEXT NOT NULL DEFAULT 'stars',
ADD COLUMN     "options" JSONB;

-- AlterTable
ALTER TABLE "FeedbackResponse" ADD COLUMN     "choice" TEXT;
