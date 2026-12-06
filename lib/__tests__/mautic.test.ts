import test from "node:test";
import assert from "node:assert/strict";
import {
  buildBasicAuthHeader,
  dispatchMauticEmail,
  enrollContactsInMauticCampaign,
  getMauticOverview,
  isPreviewMockMode,
  mapUserToMauticContactPayload,
  readMauticConfig,
  syncContactsToMautic,
  toggleMauticPublish,
} from "../mautic-server.ts";

test("readMauticConfig and isPreviewMockMode default to PREVIEW_MOCK when MAUTIC_BASE_URL is unset", () => {
  const cfg = readMauticConfig({});
  assert.equal(cfg.baseUrl, "");
  assert.equal(isPreviewMockMode(cfg), true);

  const configured = readMauticConfig({
    MAUTIC_BASE_URL: "https://mautic.example.com/",
    MAUTIC_USERNAME: "admin",
    MAUTIC_PASSWORD: "secret",
  });
  assert.equal(configured.baseUrl, "https://mautic.example.com");
  assert.equal(isPreviewMockMode(configured), false);

  const forcedMock = readMauticConfig({
    MAUTIC_BASE_URL: "https://mautic.example.com",
    MAUTIC_USERNAME: "admin",
    MAUTIC_PASSWORD: "secret",
    MAUTIC_PREVIEW_MOCK: "true",
  });
  assert.equal(isPreviewMockMode(forcedMock), true);
});

test("buildBasicAuthHeader encodes username and password in base64", () => {
  assert.equal(buildBasicAuthHeader("admin", "secret"), "Basic YWRtaW46c2VjcmV0");
});

test("mapUserToMauticContactPayload splits fullName and assigns Sentinel tags", () => {
  const mapped = mapUserToMauticContactPayload({
    email: "Alice.Mercer@Acme.com ",
    fullName: "Alice Jane Mercer",
    company: "Acme HR",
    subscriptionTier: "PRO",
    newsletterSubscribed: true,
  });

  assert.equal(mapped.email, "alice.mercer@acme.com");
  assert.equal(mapped.firstname, "Alice");
  assert.equal(mapped.lastname, "Jane Mercer");
  assert.equal(mapped.company, "Acme HR");
  assert.deepEqual(mapped.tags, ["sentinel-user", "newsletter-opt-in", "tier-pro"]);
});

test("Preview Mock workflow supports overview, contact sync, email send, and campaign enroll", async () => {
  const overviewBefore = await getMauticOverview();
  assert.equal(overviewBefore.mode, "PREVIEW_MOCK");
  assert.ok(overviewBefore.contacts.length >= 3);

  const syncRes = await syncContactsToMautic(
    [
      {
        email: "preview.tester@sentinel.local",
        fullName: "Preview Tester",
        company: "Sentinel QA",
        subscriptionTier: "ENTERPRISE",
        newsletterSubscribed: true,
      },
    ],
    1
  );
  assert.equal(syncRes.mode, "PREVIEW_MOCK");
  assert.equal(syncRes.syncedCount, 1);
  assert.equal(syncRes.segmentAssigned, true);

  const sendRes = await dispatchMauticEmail(21, "segment");
  assert.equal(sendRes.mode, "PREVIEW_MOCK");
  assert.ok(sendRes.sentCount >= 1);

  const enrollRes = await enrollContactsInMauticCampaign(10, syncRes.contactIds);
  assert.equal(enrollRes.mode, "PREVIEW_MOCK");
  assert.equal(enrollRes.enrolledCount, 1);

  const sendTemplateRes = await dispatchMauticEmail(22, "contacts", undefined, syncRes.contactIds);
  assert.equal(sendTemplateRes.mode, "PREVIEW_MOCK");
  assert.equal(sendTemplateRes.sentCount, 1);

  const toggleOff = await toggleMauticPublish("all_campaigns", false);
  assert.equal(toggleOff.mode, "PREVIEW_MOCK");
  assert.equal(toggleOff.isPublished, false);
  assert.ok(toggleOff.updatedCount >= 2);
});
