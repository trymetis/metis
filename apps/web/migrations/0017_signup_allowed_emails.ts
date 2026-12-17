import { schemaMigration } from "@/db/migrations";

export default schemaMigration("0017_signup_allowed_emails", [
  "ALTER TABLE `instance_config` ADD `signup_allowed_emails` text",
]);
