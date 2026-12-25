import type { Migration } from "@/db/migrations";

import baseline from "./0000_baseline";
import workflowEngine from "./0001_workflow_engine";
import dropBillingColumns from "./0002_drop_billing_columns";
import mailSmtpPlain from "./0003_mail_smtp_plain";
import trustedProxies from "./0004_trusted_proxies";
import mailCacheDays from "./0005_mail_cache_days";
import addressBooks from "./0006_address_books";
import revocationAndRevisionAuthor from "./0007_revocation_and_revision_author";
import invitesAndInstanceRoles from "./0008_invites_and_instance_roles";
import mailSignatures from "./0009_mail_signatures";
import exportRecords from "./0010_export_records";
import themes from "./0011_themes";
import twoFactorMethods from "./0012_two_factor_methods";
import gatewayPushSecret from "./0013_gateway_push_secret";
import workflowSpool from "./0014_workflow_spool";
import workflowRecords from "./0015_workflow_records";
import gatewayServers from "./0016_gateway_servers";
import cleanLinks from "./0017_clean_links";
import timeFormat from "./0018_time_format";
import resourceOrder from "./0019_resource_order";
import assistantThreads from "./0020_assistant_threads";
import mastraThreads from "./0021_mastra_threads";

export const MIGRATIONS: readonly Migration[] = [
  baseline,
  workflowEngine,
  dropBillingColumns,
  mailSmtpPlain,
  trustedProxies,
  mailCacheDays,
  addressBooks,
  revocationAndRevisionAuthor,
  invitesAndInstanceRoles,
  mailSignatures,
  exportRecords,
  themes,
  twoFactorMethods,
  gatewayPushSecret,
  workflowSpool,
  workflowRecords,
  gatewayServers,
  cleanLinks,
  timeFormat,
  resourceOrder,
  assistantThreads,
  mastraThreads,
];
