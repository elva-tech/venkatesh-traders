type FunctionErrorLike = {
  message?: string;
  context?: unknown;
};

/** Includes the endpoint and raw server response so deployment/configuration errors are actionable. */
export async function getEdgeFunctionErrorMessage(
  error: unknown,
  action: string,
  functionName: string,
  supabaseUrl: string
): Promise<string> {
  const functionError = error as FunctionErrorLike | null;
  const response = functionError?.context;
  const endpoint = `${supabaseUrl.replace(/\/$/, '')}/functions/v1/${functionName}`;

  if (response instanceof Response) {
    const rawBody = await response.clone().text().catch(() => '');
    let detail = rawBody.trim();
    try {
      const parsed = JSON.parse(rawBody) as {
        error?: unknown;
        message?: unknown;
        msg?: unknown;
        diagnostic?: unknown;
      };
      detail = [parsed.error, parsed.message, parsed.msg]
        .find((part): part is string => typeof part === 'string' && Boolean(part.trim())) ?? rawBody.trim();
      if (parsed.diagnostic && typeof parsed.diagnostic === 'object') {
        detail += `\nDiagnostic: ${JSON.stringify(parsed.diagnostic)}`;
      }
    } catch {
      // Keep a non-JSON response body as-is for debugging.
    }
    detail = detail.slice(0, 700);

    if (response.status === 404) {
      return `${action} failed: Supabase returned HTTP 404 for function "${functionName}".\nEndpoint: ${endpoint}\nResponse: ${detail || functionError?.message || 'Function not found.'}\nCheck that this exact function is deployed to project ${new URL(supabaseUrl).hostname.split('.')[0]}.`;
    }
    if (response.status === 401 || response.status === 403) {
      return `${action} failed: HTTP ${response.status} from "${functionName}".\nEndpoint: ${endpoint}\nResponse: ${detail || functionError?.message || 'Authentication was rejected.'}`;
    }
    return `${action} failed: HTTP ${response.status} from "${functionName}".\nEndpoint: ${endpoint}\nResponse: ${detail || functionError?.message || 'No response body.'}`;
  }

  return `${action} failed for function "${functionName}".\nEndpoint: ${endpoint}\nNetwork/client error: ${functionError?.message || String(error) || 'The function could not be reached.'}`;
}
