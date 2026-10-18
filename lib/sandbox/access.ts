export type SandboxRuntime = {
  SANDBOX_ENABLED?: string;
  SANDBOX_RESEARCH_TOKEN?: string;
  SANDBOX_OPTIMIZER_TOKEN?: string;
};
export async function authorizeSandbox(
  request: Request,
  runtime: SandboxRuntime,
  role: 'researcher' | 'optimizer' = 'researcher',
) {
  if (runtime.SANDBOX_ENABLED !== 'true')
    return new Response('Sandbox is disabled.', { status: 404 });
  if (
    runtime.SANDBOX_RESEARCH_TOKEN &&
    runtime.SANDBOX_RESEARCH_TOKEN === runtime.SANDBOX_OPTIMIZER_TOKEN
  )
    return new Response(
      'Researcher and optimizer credentials must be distinct.',
      { status: 503 },
    );
  const expected =
    role === 'researcher'
      ? runtime.SANDBOX_RESEARCH_TOKEN
      : runtime.SANDBOX_OPTIMIZER_TOKEN;
  if (!expected || expected.length < 32)
    return new Response('Sandbox access is not configured.', { status: 503 });
  const token =
    request.headers.get('authorization')?.replace(/^Bearer /, '') || '';
  const hash = async (value: string) =>
    new Uint8Array(
      await crypto.subtle.digest('SHA-256', new TextEncoder().encode(value)),
    );
  const [left, right] = await Promise.all([hash(token), hash(expected)]);
  let difference = 0;
  for (let i = 0; i < left.length; i++) difference |= left[i] ^ right[i];
  if (difference)
    return new Response('Research access required.', { status: 401 });
  if (request.method !== 'GET') {
    const origin = request.headers.get('origin');
    if (origin && origin !== new URL(request.url).origin)
      return new Response('Cross-origin writes are not allowed.', {
        status: 403,
      });
  }
  return null;
}
