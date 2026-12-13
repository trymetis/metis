PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('64008f3c-0ca1-4d81-a640-8c38d1be7cd4','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','drive-chat','openai-compatible','metis/demo',16467,1043,17510,0,0,0,5,'stop','656d3500-2f19-48d8-bcf2-c1d383b2cf04',1797067553689);
COMMIT;
