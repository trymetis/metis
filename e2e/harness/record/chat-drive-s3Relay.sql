PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('fde28e9f-d61b-4c11-9794-9a804fecd2f2','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','drive-chat','openai-compatible','metis/demo',16538,1144,17682,0,0,0,4,'stop','74a8cfb5-6197-4ab9-b9c1-73e89a100673',1797067089325);
COMMIT;
