/* eslint-env jest */
jest.mock("../../utils/prisma", () => ({
  workspace_chats: {
    count: jest.fn(),
    deleteMany: jest.fn(),
  },
}));
jest.mock("../../utils/helpers/chat/responses", () => ({
  safeJSONStringify: JSON.stringify,
}));

const { workspace_chats: table } = require("../../utils/prisma");
const { WorkspaceChats } = require("../../models/workspaceChats");

const before = new Date("2026-12-30T00:00:00Z");
const after = new Date("2026-12-31T01:00:00Z");

// Small in-memory table that applies the same filters as the real queries.
let rows;
const row = (id, workspaceId, api_session_id, lastUpdatedAt) => ({
  id,
  workspaceId,
  api_session_id,
  lastUpdatedAt,
});
const matches = (where) => (r) =>
  r.workspaceId === where.workspaceId &&
  where.api_session_id.in.includes(r.api_session_id);
const ids = () => rows.map((r) => r.id);

beforeEach(() => {
  jest.clearAllMocks();
  rows = [
    row(1, 1, "web-old", before),
    row(2, 1, "web-old", before),
    row(3, 1, "web-active", before),
    row(4, 1, "web-active", after),
    row(5, 1, "app-thread", before),
    row(6, 1, null, before),
    row(7, 2, "web-old", before),
  ];
  table.count.mockImplementation(
    async ({ where }) => rows.filter(matches(where)).length
  );
  table.deleteMany.mockImplementation(async ({ where }) => {
    const total = rows.length;
    rows = rows.filter((r) => !matches(where)(r));
    return { count: total - rows.length };
  });
});

describe("WorkspaceChats.purgeApiSessions", () => {
  test("only counts by default", async () => {
    const count = await WorkspaceChats.purgeApiSessions({
      workspaceId: 1,
      sessionIds: ["web-old"],
    });
    expect(count).toBe(2);
    expect(table.deleteMany).not.toHaveBeenCalled();
  });

  test("deletes only the given sessions in the given workspace", async () => {
    const count = await WorkspaceChats.purgeApiSessions({
      workspaceId: 1,
      sessionIds: ["web-old"],
      dryRun: false,
    });
    expect(count).toBe(2);
    expect(ids()).toEqual([3, 4, 5, 6, 7]);
  });

  test("an empty or unknown session list deletes nothing", async () => {
    for (const sessionIds of [[], ["unknown"]]) {
      await WorkspaceChats.purgeApiSessions({
        workspaceId: 1,
        sessionIds,
        dryRun: false,
      });
    }
    expect(ids()).toHaveLength(7);
  });

  test("refuses a missing workspace id or session list", async () => {
    await expect(
      WorkspaceChats.purgeApiSessions({ sessionIds: ["web-old"], dryRun: false })
    ).rejects.toThrow("Invalid workspaceId");
    await expect(
      WorkspaceChats.purgeApiSessions({ workspaceId: 1, dryRun: false })
    ).rejects.toThrow("Invalid sessionIds");
    expect(ids()).toHaveLength(7);
  });

  test("throws on a database error so the caller can retry", async () => {
    table.deleteMany.mockRejectedValue(new Error("db down"));
    await expect(
      WorkspaceChats.purgeApiSessions({
        workspaceId: 1,
        sessionIds: ["web-old"],
        dryRun: false,
      })
    ).rejects.toThrow("db down");
  });
});
