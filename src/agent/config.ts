/** Most capable current model. Override with AGENT_MODEL (e.g. claude-sonnet-5-5) for cheaper day-to-day runs. */
export const DEFAULT_MODEL = "claude-opus-5-5";

export function resolveModel(env: Record<string, string | undefined>): string {
  const override = env.AGENT_MODEL?.trim();
  return override ? override : DEFAULT_MODEL;
}
