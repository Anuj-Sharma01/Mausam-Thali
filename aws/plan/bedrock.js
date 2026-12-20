// Nova Lite through Converse. It has no structured outputs, so JSON comes back as a forced tool call.
export const MODEL_ID = "amazon.nova-lite-v1:0";
export const modelId = () => process.env.BEDROCK_MODEL_ID || MODEL_ID;

let client;
async function runtimeSend(payload, options) {
  // AWS SDK v3 comes with the Lambda runtime.
  const { BedrockRuntimeClient, ConverseCommand } =
    await import("@aws-sdk/client-bedrock-runtime");
  client ??= new BedrockRuntimeClient({
    region: process.env.BEDROCK_REGION || undefined,
    maxAttempts: 1,
  });
  return client.send(new ConverseCommand(payload), options);
}

// Returns the tool input, or null on any failure. The caller validates the contents.
export async function callTool(
  prompt,
  schema,
  { send = runtimeSend, timeout = 4000, onError } = {},
) {
  const abort = new AbortController();
  let timer;
  try {
    const result = await Promise.race([
      send(
        {
          modelId: modelId(),
          messages: [{ role: "user", content: [{ text: prompt }] }],
          toolConfig: {
            tools: [
              {
                toolSpec: {
                  name: "answer",
                  description: "Return the answer",
                  inputSchema: { json: schema },
                },
              },
            ],
            toolChoice: { tool: { name: "answer" } },
          },
          inferenceConfig: { maxTokens: 900, temperature: 0 },
        },
        { abortSignal: abort.signal },
      ),
      new Promise((_, reject) => {
        timer = setTimeout(() => {
          abort.abort();
          reject(new Error("Timeout"));
        }, timeout);
      }),
    ]);
    const use = result?.output?.message?.content?.find((b) => b.toolUse);
    return use?.toolUse.name === "answer" ? (use.toolUse.input ?? null) : null;
  } catch (error) {
    console.error("Bedrock call failed", error.name);
    onError?.(error.name);
    return null;
  } finally {
    clearTimeout(timer);
  }
}
