CREATE TYPE "public"."incident_severity" AS ENUM('low', 'medium', 'high', 'critical');--> statement-breakpoint
CREATE TYPE "public"."incident_status" AS ENUM('new', 'acknowledged', 'in_progress', 'resolved', 'closed');--> statement-breakpoint
CREATE TYPE "public"."recommendation_status" AS ENUM('draft', 'pending_approval', 'approved', 'rejected', 'applied');--> statement-breakpoint
CREATE TYPE "public"."user_role" AS ENUM('operator', 'engineer', 'admin');--> statement-breakpoint
CREATE TABLE "approaches" (
	"id" serial PRIMARY KEY NOT NULL,
	"intersection_id" varchar(32) NOT NULL,
	"direction" varchar(16) NOT NULL,
	"road_name" varchar(200) NOT NULL,
	"lanes" integer NOT NULL,
	"speed_limit_kmh" integer NOT NULL
);
--> statement-breakpoint
CREATE TABLE "approvals" (
	"id" serial PRIMARY KEY NOT NULL,
	"recommendation_id" integer NOT NULL,
	"requested_by_user_id" integer,
	"decided_by_user_id" integer,
	"decision" varchar(16),
	"comment" text,
	"decided_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "audit_log" (
	"id" serial PRIMARY KEY NOT NULL,
	"actor_user_id" integer,
	"action" varchar(80) NOT NULL,
	"entity_type" varchar(80) NOT NULL,
	"entity_id" varchar(80),
	"details" jsonb,
	"request_id" varchar(80),
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "detection_runs" (
	"id" serial PRIMARY KEY NOT NULL,
	"intersection_id" varchar(32),
	"approach" varchar(16) NOT NULL,
	"model_name" varchar(80) DEFAULT 'yolo11n' NOT NULL,
	"execution_provider" varchar(32) NOT NULL,
	"confidence_threshold" double precision NOT NULL,
	"lanes" integer NOT NULL,
	"counts" jsonb NOT NULL,
	"total_vehicles" integer NOT NULL,
	"pce" double precision NOT NULL,
	"density" double precision NOT NULL,
	"green_time_sec" integer NOT NULL,
	"inference_ms" double precision NOT NULL,
	"image_name" varchar(255),
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "incidents" (
	"id" serial PRIMARY KEY NOT NULL,
	"intersection_id" varchar(32) NOT NULL,
	"approach" varchar(16),
	"severity" "incident_severity" NOT NULL,
	"status" "incident_status" DEFAULT 'new' NOT NULL,
	"title" varchar(240) NOT NULL,
	"evidence" jsonb NOT NULL,
	"assigned_to_user_id" integer,
	"sla_due_at" timestamp with time zone NOT NULL,
	"escalated_at" timestamp with time zone,
	"resolved_at" timestamp with time zone,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "intersections" (
	"id" varchar(32) PRIMARY KEY NOT NULL,
	"name" varchar(160) NOT NULL,
	"area" varchar(120) NOT NULL,
	"city" varchar(80) DEFAULT 'Hyderabad' NOT NULL,
	"lat" double precision NOT NULL,
	"lng" double precision NOT NULL,
	"corridor" varchar(200) NOT NULL,
	"is_demo" boolean DEFAULT false NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "signal_recommendations" (
	"id" serial PRIMARY KEY NOT NULL,
	"intersection_id" varchar(32) NOT NULL,
	"status" "recommendation_status" DEFAULT 'draft' NOT NULL,
	"current_timing" jsonb NOT NULL,
	"recommended_timing" jsonb NOT NULL,
	"rationale" text NOT NULL,
	"confidence" varchar(16) DEFAULT 'Medium' NOT NULL,
	"synthetic_input" boolean DEFAULT true NOT NULL,
	"created_by_user_id" integer,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "traffic_records" (
	"id" serial PRIMARY KEY NOT NULL,
	"intersection_id" varchar(32) NOT NULL,
	"approach" varchar(16) NOT NULL,
	"observed_at" timestamp with time zone NOT NULL,
	"vehicles_per_minute" double precision NOT NULL,
	"lanes" integer NOT NULL,
	"speed_limit_kmh" integer,
	"left_turn_ratio" double precision,
	"straight_ratio" double precision,
	"right_turn_ratio" double precision,
	"incident" varchar(80) DEFAULT 'None' NOT NULL,
	"source" varchar(32) DEFAULT 'upload' NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL
);
--> statement-breakpoint
CREATE TABLE "users" (
	"id" serial PRIMARY KEY NOT NULL,
	"email" varchar(255) NOT NULL,
	"password_hash" text NOT NULL,
	"display_name" varchar(120) NOT NULL,
	"role" "user_role" DEFAULT 'operator' NOT NULL,
	"is_active" boolean DEFAULT true NOT NULL,
	"created_at" timestamp with time zone DEFAULT now() NOT NULL,
	"updated_at" timestamp with time zone DEFAULT now() NOT NULL,
	CONSTRAINT "users_email_unique" UNIQUE("email")
);
--> statement-breakpoint
ALTER TABLE "approaches" ADD CONSTRAINT "approaches_intersection_id_intersections_id_fk" FOREIGN KEY ("intersection_id") REFERENCES "public"."intersections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_recommendation_id_signal_recommendations_id_fk" FOREIGN KEY ("recommendation_id") REFERENCES "public"."signal_recommendations"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_requested_by_user_id_users_id_fk" FOREIGN KEY ("requested_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "approvals" ADD CONSTRAINT "approvals_decided_by_user_id_users_id_fk" FOREIGN KEY ("decided_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "audit_log" ADD CONSTRAINT "audit_log_actor_user_id_users_id_fk" FOREIGN KEY ("actor_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detection_runs" ADD CONSTRAINT "detection_runs_intersection_id_intersections_id_fk" FOREIGN KEY ("intersection_id") REFERENCES "public"."intersections"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "detection_runs" ADD CONSTRAINT "detection_runs_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_intersection_id_intersections_id_fk" FOREIGN KEY ("intersection_id") REFERENCES "public"."intersections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "incidents" ADD CONSTRAINT "incidents_assigned_to_user_id_users_id_fk" FOREIGN KEY ("assigned_to_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_recommendations" ADD CONSTRAINT "signal_recommendations_intersection_id_intersections_id_fk" FOREIGN KEY ("intersection_id") REFERENCES "public"."intersections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "signal_recommendations" ADD CONSTRAINT "signal_recommendations_created_by_user_id_users_id_fk" FOREIGN KEY ("created_by_user_id") REFERENCES "public"."users"("id") ON DELETE set null ON UPDATE no action;--> statement-breakpoint
ALTER TABLE "traffic_records" ADD CONSTRAINT "traffic_records_intersection_id_intersections_id_fk" FOREIGN KEY ("intersection_id") REFERENCES "public"."intersections"("id") ON DELETE cascade ON UPDATE no action;--> statement-breakpoint
CREATE UNIQUE INDEX "approaches_intersection_direction_uq" ON "approaches" USING btree ("intersection_id","direction");--> statement-breakpoint
CREATE INDEX "audit_log_created_idx" ON "audit_log" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "detection_runs_created_idx" ON "detection_runs" USING btree ("created_at");--> statement-breakpoint
CREATE INDEX "incidents_status_sla_idx" ON "incidents" USING btree ("status","sla_due_at");--> statement-breakpoint
CREATE INDEX "traffic_records_intersection_time_idx" ON "traffic_records" USING btree ("intersection_id","observed_at");