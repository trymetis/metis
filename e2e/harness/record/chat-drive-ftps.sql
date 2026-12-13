PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('4f43b9a0-d913-4fda-89db-3ccdb80787b7','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','drive-chat','openai-compatible','metis/demo',14233,1509,15742,0,0,0,4,'stop','ac987a59-f376-486e-b0c5-b0d6748b3a9c',1796983441924);
COMMIT;
