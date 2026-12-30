/* eslint-env jest, node */

/**
 * RagmyAI: onlyFromContext on POST /v1/workspace/:slug/stream-chat.
 * On: the strict rule is added after the workspace prompt and "@agent" does not
 * start an agent. Off or missing: nothing changes.
 */

jest.mock("../../../models/workspaceChats", () => ({
  WorkspaceChats: { new: jest.fn(), markThreadHistoryInvalidV2: jest.fn() },
}));
jest.mock("../../../models/workspaceParsedFiles", () => ({
  WorkspaceParsedFiles: { getContextFiles: jest.fn(async () => []) },
}));
jest.mock("../../../models/telemetry", () => ({
  Telemetry: { sendTelemetry: jest.fn() },
}));
jest.mock("../../../utils/chats/index", () => ({
  chatPrompt: jest.fn(async () => "WORKSPACE PROMPT"),
  sourceIdentifier: jest.fn(),
  recentChatHistory: jest.fn(async () => ({ rawHistory: [], chatHistory: [] })),
  grepAllSlashCommands: jest.fn(async (message) => message),
}));
jest.mock("../../../utils/helpers", () => ({
  getVectorDbClass: jest.fn(),
  getLLMProvider: jest.fn(),
}));
jest.mock("../../../utils/helpers/chat", () => ({
  fillSourceWindow: jest.fn(({ searchResults }) => ({
    contextTexts: searchResults.map((source) => source.text),
  })),
}));
jest.mock("../../../utils/helpers/chat/responses", () => ({
  writeResponseChunk: jest.fn(),
}));
jest.mock("../../../utils/DocumentManager", () => ({
  DocumentManager: jest.fn().mockImplementation(() => ({
    pinnedDocs: async () => [],
  })),
}));
jest.mock("../../../utils/agents/ephemeral", () => {
  const EphemeralAgentHandler = jest.fn();
  EphemeralAgentHandler.isAgentInvocation = jest.fn();
  return { EphemeralAgentHandler, EphemeralEventListener: jest.fn() };
});

const { ApiChatHandler } = require("../../../utils/chats/apiChatHandler");
const { WorkspaceChats } = require("../../../models/workspaceChats");
const {
  getVectorDbClass,
  getLLMProvider,
} = require("../../../utils/helpers");
const {
  EphemeralAgentHandler,
} = require("../../../utils/agents/ephemeral");

const workspace = { id: 1, slug: "workspace", chatMode: "chat", topN: 4 };
let connector;

async function chat(params = {}) {
  await ApiChatHandler.streamChat({
    response: {},
    workspace,
    message: "Do you deliver?",
    mode: "chat",
    sessionId: "visitor",
    ...params,
  });
  return connector.compressMessages.mock.calls[0]?.[0];
}

beforeEach(() => {
  jest.clearAllMocks();
  EphemeralAgentHandler.isAgentInvocation.mockReturnValue(false);
  WorkspaceChats.new.mockResolvedValue({ chat: { id: 1 } });
  connector = {
    promptWindowLimit: () => 8000,
    compressMessages: jest.fn(async () => []),
    streamingEnabled: () => true,
    streamGetChatCompletion: jest.fn(async () => ({ metrics: {} })),
    handleStream: jest.fn(async () => "reply"),
  };
  getLLMProvider.mockReturnValue(connector);
  getVectorDbClass.mockReturnValue({
    hasNamespace: async () => true,
    namespaceCount: async () => 1,
    performSimilaritySearch: async () => ({
      contextTexts: ["Open 9 to 5"],
      sources: [{ text: "Open 9 to 5" }],
      message: null,
    }),
  });
});

describe("streamChat onlyFromContext", () => {
  test("missing or false: the workspace prompt is sent unchanged", async () => {
    expect((await chat()).systemPrompt).toBe("WORKSPACE PROMPT");
    connector.compressMessages.mockClear();
    expect((await chat({ onlyFromContext: false })).systemPrompt).toBe(
      "WORKSPACE PROMPT"
    );
  });

  test("true: the rule follows the workspace prompt, the rest is unchanged", async () => {
    const args = await chat({ onlyFromContext: true });
    expect(args.systemPrompt.startsWith("WORKSPACE PROMPT\n\nStrict rules")).toBe(
      true
    );
    // Providers add "\nContext:\n" after the prompt; the rule must not look like it
    expect(args.systemPrompt).not.toContain("Context:");
    expect(args.contextTexts).toEqual(["Open 9 to 5"]);
    expect(args.userPrompt).toBe("Do you deliver?");
  });

  test("true with nothing trained: the model still answers, with the rule", async () => {
    getVectorDbClass.mockReturnValue({
      hasNamespace: async () => false,
      namespaceCount: async () => 0,
    });
    const args = await chat({ onlyFromContext: true });
    expect(args.systemPrompt).toContain("Strict rules");
    expect(args.contextTexts).toEqual([]);
  });

  test("true: @agent does not start an agent", async () => {
    EphemeralAgentHandler.isAgentInvocation.mockReturnValue(true);
    const args = await chat({
      message: "@agent search the web",
      onlyFromContext: true,
    });
    expect(EphemeralAgentHandler).not.toHaveBeenCalled();
    expect(args.systemPrompt).toContain("Strict rules");
  });

  test("the rule is never saved with the chat", async () => {
    await chat({ onlyFromContext: true });
    expect(JSON.stringify(WorkspaceChats.new.mock.calls)).not.toContain(
      "Strict rules"
    );
  });
});
