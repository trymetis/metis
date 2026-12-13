PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('51fc347a-46cf-4e40-a917-2d8a2006a729','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','drive-chat','openai-compatible','metis/demo',22404,2263,24667,0,0,0,5,'stop','4ff7457e-4b25-40d9-a789-dadd3ddcea25',1797067128214);
COMMIT;
