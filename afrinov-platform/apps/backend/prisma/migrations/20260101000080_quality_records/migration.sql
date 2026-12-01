-- A project's quality records, their history and their files (ADR-051).

-- CreateEnum
CREATE TYPE "QualityRecordKind" AS ENUM ('NCR', 'CONCESSION', 'TECHNICAL_QUERY', 'COC', 'DOCUMENT');

-- CreateEnum
CREATE TYPE "QualityRecordStatus" AS ENUM ('OPEN', 'CORRECTED', 'CLOSED', 'PENDING', 'APPROVED', 'REJECTED', 'ANSWERED', 'ISSUED', 'FILED', 'WITHDRAWN');

-- CreateEnum
CREATE TYPE "QualityDocumentSection" AS ENUM ('DRAWING', 'MATERIAL_CERTIFICATE', 'WELDING', 'NDE', 'INSPECTION', 'STRESS_RELIEF', 'TEST', 'CLIENT_SIGNED', 'PICTURE', 'OTHER');

-- CreateTable
CREATE TABLE "quality_records" (
    "id" TEXT NOT NULL,
    "project_number" TEXT NOT NULL,
    "kind" "QualityRecordKind" NOT NULL,
    "number" TEXT NOT NULL,
    "status" "QualityRecordStatus" NOT NULL,
    "title" TEXT NOT NULL,
    "step_id" TEXT,
    "section" "QualityDocumentSection",
    "document_revision" TEXT,
    "fields" JSONB NOT NULL DEFAULT '{}',
    "created_by_id" TEXT NOT NULL,
    "created_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "updated_at" TIMESTAMP(3) NOT NULL,

    CONSTRAINT "quality_records_pkey" PRIMARY KEY ("id"),
    -- Each kind moves through its own statuses; any may be withdrawn.
    CONSTRAINT "quality_records_status_check" CHECK ("status" = 'WITHDRAWN'
      OR ("kind" = 'NCR' AND "status" IN ('OPEN', 'CORRECTED', 'CLOSED'))
      OR ("kind" = 'CONCESSION' AND "status" IN ('PENDING', 'APPROVED', 'REJECTED'))
      OR ("kind" = 'TECHNICAL_QUERY' AND "status" IN ('OPEN', 'ANSWERED', 'CLOSED'))
      OR ("kind" = 'COC' AND "status" = 'ISSUED')
      OR ("kind" = 'DOCUMENT' AND "status" = 'FILED')),
    -- Only a document has a data pack section, and every document has one.
    CONSTRAINT "quality_records_section_check" CHECK (("kind" = 'DOCUMENT') = ("section" IS NOT NULL))
);

-- CreateTable
CREATE TABLE "quality_record_events" (
    "id" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "action" TEXT NOT NULL,
    "actor_id" TEXT NOT NULL,
    "at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,
    "note" TEXT,
    "data" JSONB,

    CONSTRAINT "quality_record_events_pkey" PRIMARY KEY ("id")
);

-- CreateTable
CREATE TABLE "quality_files" (
    "id" TEXT NOT NULL,
    "record_id" TEXT NOT NULL,
    "file_name" TEXT NOT NULL,
    "content_type" TEXT NOT NULL,
    "size" INTEGER NOT NULL,
    "data" BYTEA NOT NULL,
    "uploaded_by_id" TEXT NOT NULL,
    "uploaded_at" TIMESTAMP(3) NOT NULL DEFAULT CURRENT_TIMESTAMP,

    CONSTRAINT "quality_files_pkey" PRIMARY KEY ("id"),
    CONSTRAINT "quality_files_size_check" CHECK ("size" > 0 AND "size" <= 10485760),
    CONSTRAINT "quality_files_type_check" CHECK ("content_type" IN ('application/pdf', 'image/jpeg', 'image/png'))
);

-- CreateIndex
CREATE UNIQUE INDEX "quality_records_number_key" ON "quality_records"("number");

-- CreateIndex
CREATE INDEX "quality_records_project_number_kind_idx" ON "quality_records"("project_number", "kind");

-- CreateIndex
CREATE INDEX "quality_records_step_id_idx" ON "quality_records"("step_id");

-- CreateIndex
CREATE INDEX "quality_records_status_idx" ON "quality_records"("status");

-- CreateIndex
CREATE INDEX "quality_record_events_record_id_at_idx" ON "quality_record_events"("record_id", "at");

-- CreateIndex
CREATE INDEX "quality_files_record_id_idx" ON "quality_files"("record_id");

-- AddForeignKey
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_project_number_fkey" FOREIGN KEY ("project_number") REFERENCES "projects"("project_number") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_step_id_fkey" FOREIGN KEY ("step_id") REFERENCES "quality_plan_steps"("id") ON DELETE SET NULL ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_records" ADD CONSTRAINT "quality_records_created_by_id_fkey" FOREIGN KEY ("created_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_record_events" ADD CONSTRAINT "quality_record_events_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "quality_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_record_events" ADD CONSTRAINT "quality_record_events_actor_id_fkey" FOREIGN KEY ("actor_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_files" ADD CONSTRAINT "quality_files_record_id_fkey" FOREIGN KEY ("record_id") REFERENCES "quality_records"("id") ON DELETE CASCADE ON UPDATE CASCADE;

-- AddForeignKey
ALTER TABLE "quality_files" ADD CONSTRAINT "quality_files_uploaded_by_id_fkey" FOREIGN KEY ("uploaded_by_id") REFERENCES "users"("id") ON DELETE RESTRICT ON UPDATE CASCADE;
