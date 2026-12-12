import { expect, test } from "@playwright/test";
import { signInWithApi } from "../fixtures/auth";
import { hydrated } from "./_w15/hydration";
import { SKIP_REASON, SUPABASE_ENABLED } from "./_w15/supabase";
import {
  deletePlansTitled,
  fillPlanToReview,
  karachiWall,
  openCreate,
  planIdFromShareSheet,
  unique,
} from "./create.support";

/**
 * Phase 1 golden path (docs/design.md §2.5 flows 2 and 3), through the real UI with two real users:
 * the host creates and publishes a plan -> a second person opens the shared link and asks to join ->
 * the host approves in S7 -> the member now sees the exact meeting point.
 */
test.skip(!SUPABASE_ENABLED, SKIP_REASON);
test.describe.configure({ mode: "serial" });

const TITLE = unique("E2E Golden cricket");
const MEETING = "E2E-golden-meeting-gate-9";

test.afterAll(async () => {
  await deletePlansTitled(TITLE);
});

test("host publishes, a second user requests, the host approves, the member sees the meeting point", async ({
  browser,
}) => {
  test.setTimeout(120_000);

  // --- Host (a verified host, Fahad F.) creates and publishes through the stepper -------------------
  const hostContext = await browser.newContext({ ...test.info().project.use });
  const host = await hostContext.newPage();
  await signInWithApi(hostContext, 5);

  await openCreate(host);
  await fillPlanToReview(host, {
    category: "Sports",
    title: TITLE,
    description: "Bring water. We play on the main ground.",
    city: "Islamabad",
    startsAt: karachiWall(7, 18),
    area: "F-7 Markaz",
    meetingPoint: MEETING,
    capacity: 6,
    costTotal: 3000,
    joinMode: "You approve",
    audience: "family",
  });

  // The review shows what people will see (the details and a live card preview), and warns that
  // the audience is final.
  await expect(host.locator('[data-review="title"]')).toHaveText(TITLE);
  await expect(
    host.getByRole("group", { name: "Live preview" }).getByRole("heading", { name: TITLE }),
  ).toBeVisible();
  await expect(host.getByText("You can't change who can join after you publish.")).toBeVisible();
  await host.getByRole("button", { name: "Publish plan", exact: true }).click();

  // Share sheet: WhatsApp first, a link to the plan page.
  const planId = await planIdFromShareSheet(host);
  const dialog = host.getByRole("dialog", { name: "Your plan is live" });
  const whatsapp = dialog.getByRole("link", { name: "Share on WhatsApp" });
  await expect(whatsapp).toHaveAttribute("href", /^https:\/\/wa\.me\/\?text=/);
  expect(decodeURIComponent((await whatsapp.getAttribute("href")) ?? "")).toContain(`/p/${planId}`);

  // --- A second person opens the link and asks to join ----------------------------------------------
  const guestContext = await browser.newContext({ ...test.info().project.use });
  const guest = await guestContext.newPage();
  await signInWithApi(guestContext, 1);
  await guest.goto(`/p/${planId}`);
  await expect(guest.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await expect(
    guest.getByText("PKR 500 per person").or(guest.getByText(/Rs\.?\s?500 per person/)),
  ).toBeVisible();
  await expect(
    guest.getByText("The exact meeting point is shared with people who are going."),
  ).toBeVisible();
  await expect(guest.getByText(MEETING)).toHaveCount(0);

  const request = guest.getByRole("button", { name: "Request to join" });
  await hydrated(request);
  await request.click();
  // The inline state and the toast both say "Request sent" (the toast is gone after a few seconds).
  await expect(guest.locator("[data-join-state]")).toHaveAttribute("data-join-state", "requested");
  await expect(guest.locator("[data-join-state]")).toContainText("Request sent");

  // --- The host sees the request under My plans, and answers it in S7 -------------------------------
  await host.goto("/plans");
  await expect(host.getByRole("heading", { level: 1, name: "My plans" })).toBeVisible();
  // The host may have other plans with requests: pick the card of this plan.
  const manage = host
    .getByRole("listitem")
    .filter({ has: host.getByRole("heading", { name: TITLE }) })
    .getByRole("link", { name: "1 request waiting" });
  await expect(manage).toBeVisible();
  await manage.click();

  await expect(host).toHaveURL(new RegExp(`/plans/${planId}/requests$`));
  await expect(host.getByRole("heading", { level: 1, name: TITLE })).toBeVisible();
  await expect(host.getByTestId("roster-summary")).toHaveText(
    "0 going, 1 waiting for your answer, 0 on the waitlist",
  );
  const approve = host.getByRole("button", { name: "Approve Bilal B." });
  await hydrated(approve);
  await approve.click();
  await expect(host.getByText("Bilal B. approved")).toBeVisible();
  await expect(host.getByTestId("roster-summary")).toHaveText(
    "1 going, 0 waiting for your answer, 0 on the waitlist",
  );
  await expect(host.getByTestId("going-member")).toContainText("Bilal B.");

  // --- The member now sees the exact meeting point ---------------------------------------------------
  await guest.reload();
  await expect(guest.getByText("You're going")).toBeVisible();
  await expect(guest.getByText(MEETING)).toBeVisible();

  await hostContext.close();
  await guestContext.close();
});
