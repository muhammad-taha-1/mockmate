-- CreateEnum
CREATE TYPE "NoteSignal" AS ENUM ('STRONG', 'MIXED', 'WEAK');

-- AlterTable
ALTER TABLE "InterviewerNote" ADD COLUMN     "signal" "NoteSignal";
