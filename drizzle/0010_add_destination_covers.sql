CREATE TYPE "public"."destination_cover_source" AS ENUM('unsplash', 'google');--> statement-breakpoint
CREATE TABLE "destination_covers" (
	"id" serial PRIMARY KEY NOT NULL,
	"destinationKey" varchar(255) NOT NULL,
	"source" "destination_cover_source" NOT NULL,
	"unsplashPhotoId" varchar(64),
	"unsplashUrl" text,
	"authorName" text,
	"authorUrl" text,
	"googlePlaceId" varchar(255),
	"googlePhotoReference" text,
	"googleAttribution" text,
	"createdAt" timestamp DEFAULT now() NOT NULL,
	"updatedAt" timestamp DEFAULT now() NOT NULL,
	CONSTRAINT "destination_covers_destinationKey_unique" UNIQUE("destinationKey")
);
--> statement-breakpoint
ALTER TABLE "destination_covers" ENABLE ROW LEVEL SECURITY;
