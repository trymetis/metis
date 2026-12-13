PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('554cbd9c-eafd-45bc-ba84-1f97135f6540','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','workspace-chat','openai-compatible','metis/demo',17293,386,17679,0,0,0,4,'stop','7cde02c9-bfa1-40e8-821c-46598f89cbaf',1797067884902);
COMMIT;
