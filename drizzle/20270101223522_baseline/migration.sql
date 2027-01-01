CREATE TYPE "auth_provider" AS ENUM('local', 'google');--> statement-breakpoint
CREATE TYPE "user_role" AS ENUM('student', 'teacher', 'admin');--> statement-breakpoint
CREATE TYPE "education_level" AS ENUM('SD', 'SMP', 'SMA', 'Umum');--> statement-breakpoint
CREATE TYPE "grade" AS ENUM('4', '5', '6', '7', '8', '9', '10', '11', '12', 'Gap Year', 'Umum');--> statement-breakpoint
CREATE TYPE "grading_status" AS ENUM('Perlu Dinilai', 'Selesai');--> statement-breakpoint
CREATE TYPE "transaction_status" AS ENUM('Menunggu', 'Berhasil', 'Gagal', 'Kedaluwarsa');--> statement-breakpoint
CREATE TYPE "material_type" AS ENUM('text', 'document', 'video');--> statement-breakpoint
CREATE TABLE "users" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"fullname" varchar(255) NOT NULL,
	"email" varchar(255) NOT NULL UNIQUE,
	"password_hash" text,
	"whatsapp" varchar(20),
	"role" "user_role" DEFAULT 'student'::"user_role" NOT NULL,
	"auth_provider" "auth_provider" DEFAULT 'local'::"auth_provider" NOT NULL,
	"google_id" varchar(255) UNIQUE,
	"is_member" boolean DEFAULT false NOT NULL,
	"onboarding_completed" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "student_profiles" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL UNIQUE,
	"level" "education_level" NOT NULL,
	"grade" "grade" NOT NULL,
	"stream" varchar(50),
	"readiness" varchar(50),
	"study_targets" jsonb DEFAULT '[]' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "auth_otp_challenges" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"code_hash" text NOT NULL,
	"attempts" integer DEFAULT 0 NOT NULL,
	"max_attempts" integer DEFAULT 5 NOT NULL,
	"expires_at" timestamp with time zone NOT NULL,
	"last_sent_at" timestamp with time zone DEFAULT now() NOT NULL,
	"used_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "sessions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"user_id" uuid NOT NULL,
	"token_hash" text NOT NULL UNIQUE,
	"user_agent" text,
	"ip_address" varchar(64),
	"expires_at" timestamp with time zone NOT NULL,
	"revoked_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tryouts" (
	"id" serial PRIMARY KEY,
	"title" varchar(255) NOT NULL,
	"level" varchar(20) NOT NULL,
	"grade" varchar(30) NOT NULL,
	"subject" varchar(100) NOT NULL,
	"category" varchar(100),
	"description" text,
	"active_period" varchar(100),
	"duration_minutes" integer NOT NULL,
	"price" integer DEFAULT 0 NOT NULL,
	"is_free" boolean DEFAULT true NOT NULL,
	"status" varchar(20) DEFAULT 'draft' NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "tryout_subtests" (
	"id" serial PRIMARY KEY,
	"tryout_id" integer NOT NULL,
	"title" varchar(150) NOT NULL,
	"description" text,
	"duration_minutes" integer NOT NULL,
	"sort_order" integer DEFAULT 1 NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "cbt_attempts" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"student_id" uuid NOT NULL,
	"tryout_id" integer NOT NULL,
	"level" varchar(20) NOT NULL,
	"exam" jsonb NOT NULL,
	"answers" jsonb DEFAULT '{}' NOT NULL,
	"essay_scores" jsonb DEFAULT '{}' NOT NULL,
	"section" integer DEFAULT 0 NOT NULL,
	"revision" integer DEFAULT 0 NOT NULL,
	"started_at" timestamp with time zone DEFAULT now() NOT NULL,
	"deadline" timestamp with time zone,
	"submitted_at" timestamp with time zone,
	"final_score" integer
);
--> statement-breakpoint
CREATE TABLE "vouchers" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"code" varchar(20) NOT NULL UNIQUE,
	"title" varchar(100) NOT NULL,
	"quota" integer NOT NULL,
	"used_count" integer DEFAULT 0 NOT NULL,
	"valid_until" varchar(10) NOT NULL,
	"applicable_packages" jsonb DEFAULT '["all"]' NOT NULL,
	"status" varchar(20) DEFAULT 'Aktif' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "essay_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"student_id" uuid NOT NULL,
	"tryout_id" integer,
	"question_id" varchar(100),
	"attempt_id" varchar(100),
	"package_name" varchar(255) NOT NULL,
	"essay_prompt" text NOT NULL,
	"essay_answer" text NOT NULL,
	"max_score" integer DEFAULT 100 NOT NULL,
	"score" integer,
	"feedback" text,
	"status" "grading_status" DEFAULT 'Perlu Dinilai'::"grading_status" NOT NULL,
	"graded_by" uuid,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"graded_at" timestamp with time zone,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "transactions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"student_id" uuid NOT NULL,
	"tryout_id" integer NOT NULL,
	"amount" integer NOT NULL,
	"payment_method" varchar(50),
	"status" "transaction_status" DEFAULT 'Menunggu'::"transaction_status" NOT NULL,
	"confirmed_at" timestamp with time zone,
	"confirmed_by" uuid,
	"provider" varchar(30),
	"external_id" varchar(255),
	"note" text,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "question_subtests" (
	"id" serial PRIMARY KEY,
	"question_id" integer NOT NULL,
	"subtest_id" integer NOT NULL,
	"created_at" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "question_subtests_unique" UNIQUE("question_id","subtest_id")
);
--> statement-breakpoint
CREATE TABLE "questions" (
	"id" serial PRIMARY KEY,
	"type" varchar(30) NOT NULL,
	"prompt" text NOT NULL,
	"options" jsonb,
	"correct_index" integer,
	"correct_indices" jsonb,
	"weight" integer DEFAULT 1 NOT NULL,
	"explanation" text,
	"created_at" timestamp DEFAULT now() NOT NULL,
	"updated_at" timestamp DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "classes" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"title" varchar(255) NOT NULL,
	"level" "education_level" NOT NULL,
	"grade" "grade" NOT NULL,
	"teacher_id" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "class_enrollments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"class_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"enrolled_by" uuid,
	"enrolled_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "class_materials" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"class_id" uuid NOT NULL,
	"title" varchar(255) NOT NULL,
	"type" "material_type" NOT NULL,
	"content" text,
	"url" text,
	"position" integer DEFAULT 0 NOT NULL,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignment_submissions" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"assignment_id" uuid NOT NULL,
	"student_id" uuid NOT NULL,
	"answer" text NOT NULL,
	"submitted_at" timestamp with time zone DEFAULT now() NOT NULL,
	"score" integer,
	"feedback" text,
	"graded_at" timestamp with time zone,
	"graded_by" uuid,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "assignments" (
	"id" uuid PRIMARY KEY DEFAULT gen_random_uuid(),
	"class_id" uuid NOT NULL,
	"title" varchar(255) NOT NULL,
	"instructions" text NOT NULL,
	"due_at" timestamp with time zone,
	"created_by" uuid,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE INDEX "auth_otp_challenges_user_id_idx" ON "auth_otp_challenges" ("user_id");--> statement-breakpoint
CREATE INDEX "sessions_user_id_idx" ON "sessions" ("user_id");--> statement-breakpoint
CREATE UNIQUE INDEX "cbt_active_student_tryout" ON "cbt_attempts" ("student_id","tryout_id") WHERE "submitted_at" is null;--> statement-breakpoint
CREATE INDEX "cbt_student_history" ON "cbt_attempts" ("student_id","started_at");--> statement-breakpoint
CREATE INDEX "cbt_tryout_level" ON "cbt_attempts" ("tryout_id","level");--> statement-breakpoint
CREATE INDEX "transactions_student_tryout" ON "transactions" ("student_id","tryout_id");--> statement-breakpoint
CREATE INDEX "transactions_status" ON "transactions" ("status");--> statement-breakpoint
CREATE INDEX "classes_level" ON "classes" ("level");--> statement-breakpoint
CREATE INDEX "classes_teacher_id" ON "classes" ("teacher_id");--> statement-breakpoint
CREATE UNIQUE INDEX "class_enrollments_class_student_unique" ON "class_enrollments" ("class_id","student_id");--> statement-breakpoint
CREATE INDEX "class_enrollments_student_id" ON "class_enrollments" ("student_id");--> statement-breakpoint
CREATE INDEX "class_materials_class_position" ON "class_materials" ("class_id","position");--> statement-breakpoint
CREATE UNIQUE INDEX "assignment_submissions_assignment_student_unique" ON "assignment_submissions" ("assignment_id","student_id");--> statement-breakpoint
CREATE INDEX "assignment_submissions_student_id" ON "assignment_submissions" ("student_id");--> statement-breakpoint
CREATE INDEX "assignment_submissions_assignment_score" ON "assignment_submissions" ("assignment_id","score");--> statement-breakpoint
CREATE INDEX "assignments_class_due_at" ON "assignments" ("class_id","due_at");--> statement-breakpoint
ALTER TABLE "student_profiles" ADD CONSTRAINT "student_profiles_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "auth_otp_challenges" ADD CONSTRAINT "auth_otp_challenges_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "sessions" ADD CONSTRAINT "sessions_user_id_users_id_fkey" FOREIGN KEY ("user_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "tryout_subtests" ADD CONSTRAINT "tryout_subtests_tryout_id_tryouts_id_fkey" FOREIGN KEY ("tryout_id") REFERENCES "tryouts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "essay_submissions" ADD CONSTRAINT "essay_submissions_student_id_users_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "essay_submissions" ADD CONSTRAINT "essay_submissions_tryout_id_tryouts_id_fkey" FOREIGN KEY ("tryout_id") REFERENCES "tryouts"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "essay_submissions" ADD CONSTRAINT "essay_submissions_graded_by_users_id_fkey" FOREIGN KEY ("graded_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_student_id_users_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_tryout_id_tryouts_id_fkey" FOREIGN KEY ("tryout_id") REFERENCES "tryouts"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "transactions" ADD CONSTRAINT "transactions_confirmed_by_users_id_fkey" FOREIGN KEY ("confirmed_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "question_subtests" ADD CONSTRAINT "question_subtests_question_id_questions_id_fkey" FOREIGN KEY ("question_id") REFERENCES "questions"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "question_subtests" ADD CONSTRAINT "question_subtests_subtest_id_tryout_subtests_id_fkey" FOREIGN KEY ("subtest_id") REFERENCES "tryout_subtests"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "classes" ADD CONSTRAINT "classes_teacher_id_users_id_fkey" FOREIGN KEY ("teacher_id") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_class_id_classes_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_student_id_users_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "class_enrollments" ADD CONSTRAINT "class_enrollments_enrolled_by_users_id_fkey" FOREIGN KEY ("enrolled_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "class_materials" ADD CONSTRAINT "class_materials_class_id_classes_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "class_materials" ADD CONSTRAINT "class_materials_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_assignment_id_assignments_id_fkey" FOREIGN KEY ("assignment_id") REFERENCES "assignments"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_student_id_users_id_fkey" FOREIGN KEY ("student_id") REFERENCES "users"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assignment_submissions" ADD CONSTRAINT "assignment_submissions_graded_by_users_id_fkey" FOREIGN KEY ("graded_by") REFERENCES "users"("id") ON DELETE SET NULL;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_class_id_classes_id_fkey" FOREIGN KEY ("class_id") REFERENCES "classes"("id") ON DELETE CASCADE;--> statement-breakpoint
ALTER TABLE "assignments" ADD CONSTRAINT "assignments_created_by_users_id_fkey" FOREIGN KEY ("created_by") REFERENCES "users"("id") ON DELETE SET NULL;