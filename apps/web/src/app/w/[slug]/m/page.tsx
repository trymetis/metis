import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getAppUser, isWorkspaceUser } from "@/auth/session";
import { AttachResourceCard } from "@/components/attach-resource-card";
import { workspaceMailboxSlugs } from "@/mail/session";
import { ALL_MAILBOXES_SLUG } from "@/workspace/path";

import { OpenLast } from "../_components/open-last";

export default async function MailIndexPage({ params }: PageProps<"/w/[slug]/m">) {
  const { slug } = await params;
  const appUser = await getAppUser(await headers(), slug);
  if (!appUser) redirect("/");
  if (!appUser.twoFactorEnabled) redirect("/2fa/setup");
  if (!isWorkspaceUser(appUser)) redirect("/");

  const slugs = await workspaceMailboxSlugs(appUser.workspaceId);
  const first = slugs[0];
  if (first) {
    return <OpenLast section="mail" slugs={[ALL_MAILBOXES_SLUG, ...slugs]} fallback={first} />;
  }

  return <AttachResourceCard resource="mailbox" workspaceSlug={slug} />;
}
