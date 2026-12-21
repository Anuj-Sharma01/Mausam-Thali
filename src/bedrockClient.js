// Bedrock Runtime client, in another account when BEDROCK_ROLE_ARN is set.
// The sync scripts copy this into each Lambda package.
const RENEW_BEFORE = 5 * 60000;

export function createBedrockClient({
  env = process.env,
  now = Date.now,
  runtime = () => import("@aws-sdk/client-bedrock-runtime"),
  sts = () => import("@aws-sdk/client-sts"),
} = {}) {
  let cached, pending;
  async function connect() {
    const { BedrockRuntimeClient, ConverseCommand } = await runtime();
    const region = env.BEDROCK_REGION || "ap-south-1";
    const options = { region, maxAttempts: 1 };
    let expiresAt = Infinity;
    if (env.BEDROCK_ROLE_ARN) {
      const { STSClient, AssumeRoleCommand } = await sts();
      const { Credentials } = await new STSClient({
        region,
        maxAttempts: 1,
      }).send(
        new AssumeRoleCommand({
          RoleArn: env.BEDROCK_ROLE_ARN,
          RoleSessionName: "mausam-thali-bedrock",
          ExternalId: env.BEDROCK_EXTERNAL_ID || undefined,
          DurationSeconds: 3600,
        }),
        { abortSignal: AbortSignal.timeout(3000) },
      );
      options.credentials = {
        accessKeyId: Credentials.AccessKeyId,
        secretAccessKey: Credentials.SecretAccessKey,
        sessionToken: Credentials.SessionToken,
      };
      expiresAt = new Date(Credentials.Expiration).getTime();
    }
    cached = {
      client: new BedrockRuntimeClient(options),
      ConverseCommand,
      expiresAt,
    };
    return cached;
  }
  // A failure is not cached: the next call tries again.
  return async function bedrock() {
    if (cached && cached.expiresAt - now() > RENEW_BEFORE) return cached;
    pending ??= connect().finally(() => (pending = null));
    return pending;
  };
}
