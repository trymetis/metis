import { schemaMigration } from "@/db/migrations";

export default schemaMigration("0017_user_llm", [
  "CREATE TABLE `user_llm` (\n\t`user_id` text PRIMARY KEY NOT NULL,\n\t`provider` text NOT NULL,\n\t`api_key` text NOT NULL,\n\t`model` text NOT NULL,\n\t`updated_at` integer NOT NULL,\n\tFOREIGN KEY (`user_id`) REFERENCES `user`(`id`) ON UPDATE no action ON DELETE cascade\n)",
  "ALTER TABLE `instance_config` ADD `llm_require_own_key` integer",
]);
