PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('42b39280-77d4-442e-b283-d88dd2f3b648','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','workspace-chat','openai-compatible','metis/demo',124180,3090,127270,0,0,0,10,'stop','df13c2f8-a4e9-4ca6-99dd-adbafb7dc10f',1797067838841);
COMMIT;
