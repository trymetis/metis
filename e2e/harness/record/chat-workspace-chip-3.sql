PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('91dde6ba-8c6e-4de2-a961-d672d7a76647','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','workspace-chat','openai-compatible','metis/demo',58137,2306,60443,0,0,0,5,'stop','c60d5e33-685b-47c8-ba75-403dbdc1873a',1796984093456);
COMMIT;
