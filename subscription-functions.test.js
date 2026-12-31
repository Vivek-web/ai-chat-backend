import assert from "node:assert/strict";
import test from "node:test";
import {
  describeChatErrorSafely,
  parseFinalChatAnswerJson,
  runFunctionCallingLoop
} from "./subscription-functions.js";

const modelContent = {
  role: "model",
  parts: [{ functionCall: { name: "getSubscriptionStatus", args: { customerId: "cust_1001" }, id: "call-1" } }]
};

test("returns a normal text response without executing a tool", async () => {
  let generationCalls = 0;
  const output = await runFunctionCallingLoop({
    contents: [{ role: "user", parts: [{ text: "Hello" }] }],
    generate: async () => {
      generationCalls++;
      return { actualModel: "test-model", result: { text: "Hello!", usageMetadata: { promptTokenCount: 1, candidatesTokenCount: 1, totalTokenCount: 2 } } };
    }
  });

  assert.equal(output.result.text, "Hello!");
  assert.equal(generationCalls, 1);
  assert.equal(output.usageMetadata.totalTokenCount, 2);
});

test("executes an approved lookup and sends a matching function response back", async () => {
  let generationCalls = 0;
  const output = await runFunctionCallingLoop({
    contents: [{ role: "user", parts: [{ text: "Check cust_1001" }] }],
    generate: async (contents) => {
      generationCalls++;
      if (generationCalls === 1) {
        return {
          actualModel: "test-model",
          result: {
            functionCalls: [{ name: "getSubscriptionStatus", args: { customerId: "cust_1001" }, id: "call-1" }],
            candidates: [{ content: modelContent }],
            usageMetadata: { promptTokenCount: 2, candidatesTokenCount: 1, totalTokenCount: 3 }
          }
        };
      }

      const responsePart = contents.at(-1).parts[0].functionResponse;
      assert.equal(responsePart.name, "getSubscriptionStatus");
      assert.equal(responsePart.id, "call-1");
      assert.deepEqual(responsePart.response.output, {
        found: true,
        status: "active",
        plan: "NovaDesk Basic",
        renewalDate: "2027-01-15"
      });
      return {
        actualModel: "test-model",
        result: { text: "The subscription is active.", usageMetadata: { promptTokenCount: 3, candidatesTokenCount: 2, totalTokenCount: 5 } }
      };
    }
  });

  assert.equal(output.result.text, "The subscription is active.");
  assert.equal(generationCalls, 2);
  assert.equal(output.usageMetadata.totalTokenCount, 8);
});

test("rejects an invalid function name without executing it", async () => {
  await assert.rejects(runFunctionCallingLoop({
    contents: [],
    generate: async () => ({
      actualModel: "test-model",
      result: {
        functionCalls: [{ name: "runArbitraryQuery", args: {} }],
        candidates: [{ content: { role: "model", parts: [{ functionCall: { name: "runArbitraryQuery", args: {} } }] } }]
      }
    })
  }), /Unsupported Gemini function name/);
});

test("rejects invalid function arguments", async () => {
  await assert.rejects(runFunctionCallingLoop({
    contents: [],
    generate: async () => ({
      actualModel: "test-model",
      result: {
        functionCalls: [{ name: "getSubscriptionStatus", args: { customerId: "not-a-customer", extra: "ignored" } }],
        candidates: [{ content: modelContent }]
      }
    })
  }), /Invalid arguments for getSubscriptionStatus/);
});

test("stops after three tool-execution rounds", async () => {
  let generationCalls = 0;
  await assert.rejects(runFunctionCallingLoop({
    contents: [],
    maxToolExecutionRounds: 3,
    generate: async () => {
      generationCalls++;
      return {
        actualModel: "test-model",
        result: {
          functionCalls: [{ name: "getSubscriptionStatus", args: { customerId: "cust_1001" }, id: `call-${generationCalls}` }],
          candidates: [{ content: modelContent }]
        }
      };
    }
  }), /function-calling round limit/);
  assert.equal(generationCalls, 4);
});

test("validates the final structured JSON answer", () => {
  assert.deepEqual(parseFinalChatAnswerJson('{"answer":"Your subscription is active."}'), {
    answer: "Your subscription is active."
  });
  assert.throws(() => parseFinalChatAnswerJson("not json"), /invalid JSON/);
  assert.throws(() => parseFinalChatAnswerJson('{"answer":"  ","extra":true}'), /expected schema/);
});

test("returns a generic public error and keeps only safe diagnostics", () => {
  const error = Object.assign(new Error("provider response included private content"), {
    status: 503,
    code: "SERVICE_UNAVAILABLE"
  });
  const safeError = describeChatErrorSafely(error);

  assert.equal(safeError.publicMessage, "AI error");
  assert.deepEqual(safeError.diagnostics, {
    name: "Error",
    status: 503,
    code: "SERVICE_UNAVAILABLE"
  });
  assert.equal(JSON.stringify(safeError).includes(error.message), false);
});
