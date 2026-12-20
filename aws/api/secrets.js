async function retrieve(id) {
  const { SecretsManagerClient, GetSecretValueCommand } =
    await import("@aws-sdk/client-secrets-manager");
  const client = new SecretsManagerClient({
    region: process.env.AWS_REGION || "ap-south-1",
    maxAttempts: 2,
  });
  return client.send(new GetSecretValueCommand({ SecretId: id }), {
    abortSignal: AbortSignal.timeout(2000),
  });
}

export function createSecretReader(
  read = retrieve,
  now = Date.now,
  env = process.env,
) {
  const id = process.env.SECRET_ID || "mausam-thali/api-keys";
  let cached,
    expiresAt = 0;
  let pending;
  return async (field = "MANDI_KEY") => {
    if (!["MANDI_KEY", "USDA_API_KEY", "FOODOSCOPE_API_KEY"].includes(field))
      throw Error("Unknown credential");
    // Local runs keep keys in .env; Lambda has none set and uses Secrets Manager.
    const local = env[field]?.trim();
    if (local) return Object.freeze({ [field]: local });
    if (!cached || now() >= expiresAt) {
      pending ??= Promise.resolve()
        .then(() => read(id))
        .then((response) => {
          try {
            cached = JSON.parse(response.SecretString);
          } catch {
            throw Error("Invalid secret payload");
          }
          expiresAt = now() + 300000;
        })
        .finally(() => {
          pending = null;
        });
      await pending;
    }
    const value = cached?.[field];
    if (typeof value !== "string" || !value.trim())
      throw Error("Missing credential");
    return Object.freeze({ [field]: value.trim() });
  };
}
export const getSecrets = createSecretReader();
