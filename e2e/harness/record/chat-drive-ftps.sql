PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('c64b0bdc-d2ea-4f34-a089-184e22c151ee','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','drive-chat','openai-compatible','metis/demo',28020,1560,29580,0,0,0,7,'stop','bb0e9bb3-45ac-4d61-bdb0-a87440dcb540',1797067533766);
COMMIT;
