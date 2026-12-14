ALTER TABLE "Survey" ADD COLUMN "isShared" BOOL NOT NULL DEFAULT false;

CREATE TABLE "SurveyAccess" (
    "id" UUID NOT NULL DEFAULT gen_random_uuid(),
    "surveyId" UUID NOT NULL,
    "userId" UUID NOT NULL,
    "canRespond" BOOL NOT NULL DEFAULT false,
    "canEdit" BOOL NOT NULL DEFAULT false,
    "createdAt" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updatedAt" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "SurveyAccess_pkey" PRIMARY KEY ("id")
);

CREATE UNIQUE INDEX "SurveyAccess_surveyId_userId_key" ON "SurveyAccess"("surveyId", "userId");
CREATE INDEX "SurveyAccess_userId_idx" ON "SurveyAccess"("userId");

ALTER TABLE "SurveyAccess" ADD CONSTRAINT "SurveyAccess_surveyId_fkey"
    FOREIGN KEY ("surveyId") REFERENCES "Survey"("id") ON DELETE CASCADE ON UPDATE CASCADE;
ALTER TABLE "SurveyAccess" ADD CONSTRAINT "SurveyAccess_userId_fkey"
    FOREIGN KEY ("userId") REFERENCES "User"("id") ON DELETE CASCADE ON UPDATE CASCADE;
