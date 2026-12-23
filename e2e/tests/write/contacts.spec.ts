import { expect, test, uniqueName } from "../fixtures";
import { mailPath, workspacePath } from "../harness";
import {
  expandSummary,
  mailRow,
  openMail,
  openMessageDetails,
  rowLabel,
  summaryCard,
} from "../mail";

interface Match {
  email: string;
  accountId: string;
  bookId: string;
  contactId: string;
}

export default function contactSpecs() {
  test("create, edit and delete a contact from the Contacts section, with its website and notes links cleaned", async ({
    page,
    account,
  }, testInfo) => {
    const name = uniqueName(testInfo);
    await page.goto(workspacePath(account, "/p/all/all"));

    await page.getByRole("button", { name: "New contact", exact: true }).click();
    const dialog = page.getByRole("dialog", { name: "New contact" });
    await dialog.getByRole("textbox", { name: "Display name" }).fill(name);
    await dialog
      .getByRole("textbox", { name: "Email 1", exact: true })
      .fill(`${name}@demo.trymetis.email`);
    await dialog.getByRole("button", { name: "Save", exact: true }).click();
    await expect(dialog).toBeHidden();
    const card = page.getByRole("article", { name });
    await expect(card.getByRole("heading", { level: 1, name })).toBeVisible();

    await card.getByRole("button", { name: "Edit contact", exact: true }).click();
    const edit = page.getByRole("dialog", { name: "Edit contact" });
    await edit.getByRole("textbox", { name: "Organization" }).fill("Harbour Hall Venues");
    await edit
      .getByRole("textbox", { name: "Website" })
      .fill("https://harbourhall.example/?utm_source=newsletter");
    await edit
      .getByRole("textbox", { name: "Notes" })
      .fill("Book through https://harbourhall.example/book?utm_campaign=spring&id=7.");
    await edit.getByRole("button", { name: "Save", exact: true }).click();
    await expect(edit).toBeHidden();
    await expect(card.getByText("Harbour Hall Venues").first()).toBeVisible();
    const website = card.getByRole("link", {
      name: "https://harbourhall.example/?utm_source=newsletter",
      exact: true,
    });
    await expect(website).toHaveAttribute("href", "https://harbourhall.example/");
    await expect(website).toHaveAttribute("target", "_blank");
    await expect(
      card.getByRole("link", {
        name: "https://harbourhall.example/book?utm_campaign=spring&id=7",
        exact: true,
      }),
    ).toHaveAttribute("href", "https://harbourhall.example/book?id=7");

    await card.getByRole("button", { name: "More actions" }).click();
    await page.getByRole("menuitem", { name: "Delete contact", exact: true }).click();
    await page
      .getByRole("alertdialog", { name: `Delete ${name}?` })
      .getByRole("button", { name: "Delete", exact: true })
      .click();
    await expect(
      page.getByRole("list", { name: "Contacts" }).getByRole("button", { name: new RegExp(name) }),
    ).toHaveCount(0);
  });

  test("an unsaved recipient is saved from the email view through the address-book picker", async ({
    page,
    account,
    rpc,
  }) => {
    const address = account.email.toLowerCase();
    const lookup = async () =>
      (
        await rpc<{ matches: Match[] }>("contacts.lookup", {
          workspaceSlug: account.workspaceSlug,
          emails: [address],
        })
      ).matches;
    expect(await lookup()).toEqual([]);

    await page.goto(mailPath(account));
    await openMail(page, "Rebrand kickoff");
    const details = await openMessageDetails(page);
    const person = details.getByRole("button", {
      name: new RegExp(`\\(${address.replaceAll(".", "\\.")}\\)$`),
    });
    await person.click();
    await page.getByRole("menu").getByRole("menuitem", { name: "Add to contacts" }).click();
    const picker = page.getByRole("dialog", { name: "Save contact" });
    await picker.getByRole("button", { name: /Studio contacts/ }).click();
    await picker.getByRole("button", { name: "Save", exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByText("Saved to Studio contacts")).toBeVisible();

    try {
      await expect.poll(async () => (await lookup()).length).toBe(1);
      if (!(await details.isVisible())) await openMessageDetails(page);
      await person.click();
      await expect(
        page.getByRole("menu").getByRole("menuitem", { name: "Open contact" }),
      ).toBeVisible();
      await page.keyboard.press("Escape");
    } finally {
      for (const match of await lookup()) {
        await rpc("contacts.delete", {
          workspaceSlug: account.workspaceSlug,
          addressBookSlug: "all",
          accountId: match.accountId,
          bookId: match.bookId,
          contactId: match.contactId,
        });
      }
    }
  });

  test("the summary Contact card saves the person to a picked address book", async ({
    page,
    account,
    rpc,
  }) => {
    const address = "layla@saffronandsage.ae";
    const lookup = async () =>
      (
        await rpc<{ matches: Match[] }>("contacts.lookup", {
          workspaceSlug: account.workspaceSlug,
          emails: [address],
        })
      ).matches;
    expect(await lookup()).toEqual([]);

    await page.goto(mailPath(account));
    await expect(
      rowLabel(mailRow(page, "Introducing Layla Haddad from Saffron & Sage"), "Work"),
    ).toBeVisible();
    await openMail(page, "Introducing Layla Haddad from Saffron & Sage");
    await expandSummary(page);
    const card = summaryCard(page);
    await card.getByRole("button", { name: "Save contact", exact: true }).click();
    const picker = page.getByRole("dialog", { name: "Save contact" });
    await picker.getByRole("button", { name: /Studio contacts/ }).click();
    await picker.getByRole("button", { name: "Save", exact: true }).click();
    await expect(picker).toBeHidden();
    await expect(page.getByText("Saved to Studio contacts")).toBeVisible();

    try {
      await expect.poll(async () => (await lookup()).length).toBe(1);
      const [saved] = await lookup();
      const contact = await rpc<{ name: { display: string } }>("contacts.get", {
        workspaceSlug: account.workspaceSlug,
        addressBookSlug: "all",
        accountId: saved?.accountId,
        bookId: saved?.bookId,
        contactId: saved?.contactId,
      });
      expect(contact.name.display).toBe("Layla Haddad");
      await expect(card.getByRole("button", { name: "Open contact", exact: true })).toBeVisible();
    } finally {
      for (const match of await lookup()) {
        await rpc("contacts.delete", {
          workspaceSlug: account.workspaceSlug,
          addressBookSlug: "all",
          accountId: match.accountId,
          bookId: match.bookId,
          contactId: match.contactId,
        });
      }
    }
  });
}
