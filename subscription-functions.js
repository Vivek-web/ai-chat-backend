import { z } from "zod";

const chatResponseSchema = z.object({
  answer: z.string().trim().min(1)
}).strict();

export function parseFinalChatAnswerJson(text) {
  let parsedResponse;
  try {
    parsedResponse = JSON.parse(text);
  } catch {
    throw new Error("Gemini returned invalid JSON");
  }

  const validatedResponse = chatResponseSchema.safeParse(parsedResponse);
  if (!validatedResponse.success) {
    throw new Error("Gemini response did not match the expected schema");
  }
  return validatedResponse.data;
}

export function describeChatErrorSafely(error) {
  return {
    publicMessage: "AI error",
    diagnostics: {
      name: typeof error?.name === "string" ? error.name : "Error",
      ...(Number.isInteger(error?.status) ? { status: error.status } : {}),
      ...(typeof error?.code === "string" || Number.isInteger(error?.code) ? { code: error.code } : {})
    }
  };
}

export const subscriptionFunctionDeclarations = [
  {
    name: "getSubscriptionStatus",
    description: "Look up the mock subscription status for a customer using their customer ID.",
    parametersJsonSchema: {
      type: "object",
      properties: {
        customerId: {
          type: "string",
          pattern: "^cust_[0-9]{4}$",
          description: "Customer ID in the format cust_1234."
        }
      },
      required: ["customerId"],
      additionalProperties: false
    },
    responseJsonSchema: {
      type: "object",
      properties: {
        found: { type: "boolean" },
        status: { type: "string" },
        plan: { type: "string" },
        renewalDate: { type: ["string", "null"] }
      },
      required: ["found"]
    }
  }
];

const customerIdSchema = z.object({
  customerId: z.string().regex(/^cust_[0-9]{4}$/)
}).strict();

const mockSubscriptions = Object.freeze({
  cust_1001: Object.freeze({ status: "active", plan: "NovaDesk Basic", renewalDate: "2027-01-15" }),
  cust_1002: Object.freeze({ status: "past_due", plan: "NovaDesk Basic", renewalDate: "2027-02-01" }),
  cust_1003: Object.freeze({ status: "canceled", plan: "NovaDesk Basic", renewalDate: null })
});

const functionHandlers = Object.freeze({
  getSubscriptionStatus(args) {
    const subscription = mockSubscriptions[args.customerId];
    return subscription
      ? { found: true, ...subscription }
      : { found: false, message: "No subscription record was found for that customer ID." };
  }
});

function validateFunctionCall(functionCall) {
  if (!functionCall || typeof functionCall.name !== "string" || !Object.hasOwn(functionHandlers, functionCall.name)) {
    throw new Error("Unsupported Gemini function name.");
  }

  const parsedArgs = customerIdSchema.safeParse(functionCall.args);
  if (!parsedArgs.success) {
    throw new Error("Invalid arguments for getSubscriptionStatus.");
  }

  return { name: functionCall.name, args: parsedArgs.data, id: functionCall.id };
}

export function executeSubscriptionFunctionCall(functionCall) {
  const validatedCall = validateFunctionCall(functionCall);
  const output = functionHandlers[validatedCall.name](validatedCall.args);
  return {
    name: validatedCall.name,
    ...(typeof validatedCall.id === "string" ? { id: validatedCall.id } : {}),
    response: { output }
  };
}

export function aggregateUsageMetadata(usageEntries) {
  if (usageEntries.length === 0) return undefined;

  const aggregate = {};
  for (const field of ["promptTokenCount", "candidatesTokenCount", "totalTokenCount"]) {
    const values = usageEntries.map((entry) => entry?.[field]);
    aggregate[field] = values.every((value) => Number.isInteger(value) && value >= 0)
      ? values.reduce((sum, value) => sum + value, 0)
      : undefined;
  }

  const cachedValues = usageEntries.map((entry) => entry?.cachedContentTokenCount ?? 0);
  aggregate.cachedContentTokenCount = cachedValues.every((value) => Number.isInteger(value) && value >= 0)
    ? cachedValues.reduce((sum, value) => sum + value, 0)
    : undefined;
  return aggregate;
}

export async function runFunctionCallingLoop({ contents, generate, maxToolExecutionRounds = 3 }) {
  const conversationContents = [...contents];
  const usageEntries = [];
  const modelsUsed = new Set();
  let toolExecutionRounds = 0;
  let finalResult;
  let actualModel;

  while (true) {
    const generated = await generate(conversationContents);
    finalResult = generated.result;
    actualModel = generated.actualModel;
    if (typeof actualModel === "string") modelsUsed.add(actualModel);
    usageEntries.push(finalResult.usageMetadata);

    const functionCalls = finalResult.functionCalls ?? [];
    if (!Array.isArray(functionCalls)) {
      throw new Error("Gemini returned invalid function-call data.");
    }
    if (functionCalls.length === 0) {
      return {
        result: finalResult,
        actualModel,
        usageMetadata: aggregateUsageMetadata(usageEntries),
        modelsUsed: [...modelsUsed],
        conversationContents
      };
    }
    if (toolExecutionRounds >= maxToolExecutionRounds) {
      throw new Error("Gemini exceeded the function-calling round limit.");
    }

    const modelContent = finalResult.candidates?.[0]?.content;
    if (!modelContent) {
      throw new Error("Gemini returned a function call without model content.");
    }

    const validatedCalls = functionCalls.map(validateFunctionCall);
    const functionResponses = validatedCalls.map((call) => executeSubscriptionFunctionCall(call));
    conversationContents.push(modelContent);
    conversationContents.push({
      role: "user",
      parts: functionResponses.map((functionResponse) => ({ functionResponse }))
    });
    toolExecutionRounds++;
  }
}
