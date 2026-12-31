ALTER TABLE `group_pdf_transfers` ADD `kind` text DEFAULT 'ownership' NOT NULL;--> statement-breakpoint
ALTER TABLE `group_pdf_transfers` ADD `requested_by` text REFERENCES users(id);