import { createBedrockClient } from "./core/src/bedrockClient.js";
// Nova Micro through Converse. It has no structured outputs, so JSON comes back as a forced tool call.
export const MODEL_ID = "apac.amazon.nova-micro-v1:0";
export const modelId = () => process.env.BEDROCK_MODEL_ID || MODEL_ID;

const connect = createBedrockClient();

// Returns the tool input, or null on any failure. The caller validates the contents.
export async function callTool(
  prompt,
  schema,
  { send, timeout = 4000, onError } = {},
) {
  const abort = new AbortController();
  let timer;
  try {
    // Credentials are fetched before the model timer starts.
    if (!send) {
      const { client, ConverseCommand } = await connect();
      send = (payload, options) =>
        client.send(new ConverseCommand(payload), options);
    }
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
