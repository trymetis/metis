PRAGMA foreign_keys=OFF;
BEGIN;
INSERT INTO "ai_usage" ("id","user_id","workspace_id","feature","provider","model","input_tokens","output_tokens","total_tokens","cache_read_tokens","cache_write_tokens","reasoning_tokens","steps","finish_reason","run_id","created_at") VALUES ('111e22c7-b4fb-4fce-b25f-cd592a2d21b3','f0c4be98-b2fd-59d7-b11e-c921e7d22615','39e2a274-68d1-5615-b91e-ed3087e0400f','drive-chat','openai-compatible','metis/demo',14202,2105,16307,0,0,0,4,'stop','e48b1477-8e2f-42b1-9c7c-e51b5a81d3d4',1797067095459);
COMMIT;
