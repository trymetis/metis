import { headers } from "next/headers";
import { redirect } from "next/navigation";

import { getAppUser, isWorkspaceUser } from "@/auth/session";
import { AttachResourceCard } from "@/components/attach-resource-card";
import { workspaceAddressBookSlugs } from "@/contacts/session";
import { ALL_ADDRESS_BOOKS_SLUG } from "@/workspace/path";

import { OpenLast } from "../_components/open-last";

export default async function ContactsIndexPage({ params }: PageProps<"/w/[slug]/p">) {
  const { slug } = await params;
  const appUser = await getAppUser(await headers(), slug);
  if (!appUser) redirect("/");
  if (!isWorkspaceUser(appUser)) redirect("/");

  const slugs = await workspaceAddressBookSlugs(appUser.workspaceId);
  if (slugs.length > 0) {
    return (
      <OpenLast
        section="contacts"
        slugs={[ALL_ADDRESS_BOOKS_SLUG, ...slugs]}
        fallback={ALL_ADDRESS_BOOKS_SLUG}
      />
    );
  }

  return <AttachResourceCard resource="addressbook" workspaceSlug={slug} />;
}
