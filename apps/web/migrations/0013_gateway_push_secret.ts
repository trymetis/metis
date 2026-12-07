import { schemaMigration } from "@/db/migrations";

export default schemaMigration("0013_gateway_push_secret", [
  "ALTER TABLE `instance_config` ADD `gateway_push_secret` text",
]);
