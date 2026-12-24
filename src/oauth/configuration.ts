import { z } from 'zod'
import { SafeOAuthError } from './errors'
import type { AuthorizationServerMetadata, OAuthConfiguration } from './types'

export const DEFAULT_API_BASE_URL = 'https://api.lunchmoney.dev'
export const DEFAULT_OAUTH_BASE_URL = 'https://api.lunchmoney.app'

function isLoopbackHttp(url: URL): boolean {
  return (
    url.protocol === 'http:' &&
    ['localhost', '127.0.0.1', '[::1]'].includes(url.hostname)
  )
}

const metadataSchema = z.object({
  authorization_endpoint: z.string().url(),
  token_endpoint: z.string().url(),
  revocation_endpoint: z.string().url(),
  code_challenge_methods_supported: z
    .array(z.string())
    .refine((v) => v.includes('S256')),
  token_endpoint_auth_methods_supported: z
    .array(z.string())
    .refine((v) => v.includes('none')),
})

/**
 * Call at startup with the registered client ID and redirect URI. Returns the
 * public settings used by the OAuth workflow and rejects missing or unsafe
 * values. A native app must never add a client secret here.
 */
export function parseConfiguration(input: {
  allowLoopbackHttp?: boolean
  apiBaseUrl?: string
  clientId?: string
  oauthBaseUrl?: string
  redirectUri?: string
}): OAuthConfiguration {
  if (!input.clientId?.trim())
    throw configurationError('The public OAuth client ID is missing.')
  if (!input.redirectUri)
    throw configurationError('The OAuth redirect URI is missing.')

  const apiBaseUrl = parseBaseUrl(
    input.apiBaseUrl?.trim() || DEFAULT_API_BASE_URL,
    'API',
    input.allowLoopbackHttp,
  )
  const oauthBaseUrl = parseBaseUrl(
    input.oauthBaseUrl?.trim() || DEFAULT_OAUTH_BASE_URL,
    'OAuth',
    input.allowLoopbackHttp,
  )

  let redirect: URL
  try {
    redirect = new URL(input.redirectUri)
  } catch {
    throw configurationError('The OAuth redirect URI is not a valid URL.')
  }
  if (redirect.protocol === 'http:' || redirect.protocol === 'https:')
    throw configurationError(
      'The OAuth redirect URI must use the registered native custom scheme, not HTTP or HTTPS.',
    )

  return {
    allowLoopbackHttp: Boolean(
      input.allowLoopbackHttp && isLoopbackHttp(oauthBaseUrl),
    ),
    apiBaseUrl,
    clientId: input.clientId,
    oauthBaseUrl,
    redirectUri: redirect.toString(),
  }
}

function parseBaseUrl(
  value: string,
  service: 'API' | 'OAuth',
  allowLoopbackHttp = false,
): URL {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    throw configurationError(
      `The Lunch Money ${service} base URL must be an absolute HTTPS URL.`,
    )
  }
  if (url.protocol !== 'https:' && !(allowLoopbackHttp && isLoopbackHttp(url)))
    throw configurationError(
      `The Lunch Money ${service} base URL must use HTTPS unless support-directed loopback HTTP is explicitly enabled.`,
    )
  return url
}

function configurationError(message: string): SafeOAuthError {
  return new SafeOAuthError('configuration_invalid', message)
}

/**
 * Ask Lunch Money which URLs the app should use for sign-in, token requests,
 * and revocation. Call this before opening the browser instead of hard-coding
 * those URLs. HTTPS is required unless loopback HTTP was enabled for the
 * OAuth origin. Failures return an error that is safe to show on screen.
 */
export async function discoverAuthorizationServer(
  oauthBaseUrl: URL,
  fetcher: typeof fetch = fetch,
  allowLoopbackHttp = false,
): Promise<AuthorizationServerMetadata> {
  try {
    const url = new URL('/.well-known/oauth-authorization-server', oauthBaseUrl)
    const response = await fetcher(url, {
      headers: { Accept: 'application/json' },
    })
    if (!response.ok) throw new Error()
    const parsed = metadataSchema.parse(await response.json())
    for (const endpoint of [
      parsed.authorization_endpoint,
      parsed.token_endpoint,
      parsed.revocation_endpoint,
    ]) {
      const url = new URL(endpoint)
      if (
        url.protocol !== 'https:' &&
        !(allowLoopbackHttp && isLoopbackHttp(url))
      )
        throw new Error()
    }
    return {
      authorizationEndpoint: parsed.authorization_endpoint,
      tokenEndpoint: parsed.token_endpoint,
      revocationEndpoint: parsed.revocation_endpoint,
    }
  } catch {
    throw new SafeOAuthError(
      'discovery_failed',
      'Lunch Money OAuth configuration could not be loaded.',
    )
  }
}
