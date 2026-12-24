import {
  discoverAuthorizationServer,
  parseConfiguration,
} from '../src/oauth/configuration'

describe('configuration and discovery', () => {
  it('loads metadata that supports S256 and public clients', async () => {
    const fetcher = jest.fn().mockResolvedValue(
      Response.json({
        authorization_endpoint: 'https://oauth.test/authorize',
        token_endpoint: 'https://oauth.test/token',
        revocation_endpoint: 'https://oauth.test/revoke',
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      }),
    ) as jest.MockedFunction<typeof fetch>
    await expect(
      discoverAuthorizationServer(new URL('https://api.test'), fetcher),
    ).resolves.toEqual({
      authorizationEndpoint: 'https://oauth.test/authorize',
      tokenEndpoint: 'https://oauth.test/token',
      revocationEndpoint: 'https://oauth.test/revoke',
    })
    expect(String(fetcher.mock.calls[0]?.[0])).toBe(
      'https://api.test/.well-known/oauth-authorization-server',
    )
  })

  it('loads loopback HTTP metadata for support-directed local testing', async () => {
    const fetcher = jest.fn().mockResolvedValue(
      Response.json({
        authorization_endpoint: 'http://localhost:3002/authorize',
        token_endpoint: 'http://localhost:3002/token',
        revocation_endpoint: 'http://localhost:3002/revoke',
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      }),
    ) as jest.MockedFunction<typeof fetch>

    await expect(
      discoverAuthorizationServer(
        new URL('http://localhost:3002'),
        fetcher,
        true,
      ),
    ).resolves.toEqual({
      authorizationEndpoint: 'http://localhost:3002/authorize',
      tokenEndpoint: 'http://localhost:3002/token',
      revocationEndpoint: 'http://localhost:3002/revoke',
    })
  })

  it('rejects remote HTTP metadata even from a loopback issuer', async () => {
    const fetcher = jest.fn().mockResolvedValue(
      Response.json({
        authorization_endpoint: 'http://api.test/authorize',
        token_endpoint: 'http://api.test/token',
        revocation_endpoint: 'http://api.test/revoke',
        code_challenge_methods_supported: ['S256'],
        token_endpoint_auth_methods_supported: ['none'],
      }),
    ) as jest.MockedFunction<typeof fetch>

    await expect(
      discoverAuthorizationServer(
        new URL('http://localhost:3002'),
        fetcher,
        true,
      ),
    ).rejects.toThrow('Lunch Money OAuth configuration could not be loaded.')
  })

  it('accepts valid public configuration', () => {
    expect(
      parseConfiguration({
        apiBaseUrl: 'https://api.test',
        clientId: 'public-client',
        redirectUri: 'app.example.native:/oauth/callback',
      }).clientId,
    ).toBe('public-client')
  })

  it.each([
    {
      name: 'production defaults',
      overrides: {},
      apiOrigin: 'https://api.lunchmoney.dev',
      oauthOrigin: 'https://api.lunchmoney.app',
    },
    {
      name: 'an API-only override',
      overrides: { apiBaseUrl: 'https://api.test' },
      apiOrigin: 'https://api.test',
      oauthOrigin: 'https://api.lunchmoney.app',
    },
    {
      name: 'an OAuth-only override',
      overrides: { oauthBaseUrl: 'https://oauth.test' },
      apiOrigin: 'https://api.lunchmoney.dev',
      oauthOrigin: 'https://oauth.test',
    },
    {
      name: 'two preview overrides',
      overrides: {
        apiBaseUrl: 'https://api-beta.lunchmoney.dev',
        oauthBaseUrl: 'https://api-beta.lunchmoney.app',
      },
      apiOrigin: 'https://api-beta.lunchmoney.dev',
      oauthOrigin: 'https://api-beta.lunchmoney.app',
    },
  ])(
    'resolves $name independently',
    ({ overrides, apiOrigin, oauthOrigin }) => {
      const configuration = parseConfiguration({
        ...overrides,
        clientId: 'public-client',
        redirectUri: 'app.example.native:/oauth/callback',
      })

      expect(configuration.apiBaseUrl.origin).toBe(apiOrigin)
      expect(configuration.oauthBaseUrl.origin).toBe(oauthOrigin)
    },
  )

  it.each([
    'http://localhost:3002',
    'http://127.0.0.1:3002',
    'http://[::1]:3002',
  ])('permits support-directed loopback HTTP at %s', (origin) => {
    const configuration = parseConfiguration({
      allowLoopbackHttp: true,
      apiBaseUrl: origin,
      oauthBaseUrl: origin,
      clientId: 'public-client',
      redirectUri: 'app.example.native:/oauth/callback',
    })

    expect(configuration.apiBaseUrl.origin).toBe(origin)
    expect(configuration.oauthBaseUrl.origin).toBe(origin)
    expect(configuration.allowLoopbackHttp).toBe(true)
  })

  it('keeps OAuth discovery on HTTPS when only the API uses loopback HTTP', () => {
    const configuration = parseConfiguration({
      allowLoopbackHttp: true,
      apiBaseUrl: 'http://localhost:3002',
      clientId: 'public-client',
      redirectUri: 'app.example.native:/oauth/callback',
    })

    expect(configuration.oauthBaseUrl.origin).toBe('https://api.lunchmoney.app')
    expect(configuration.allowLoopbackHttp).toBe(false)
  })

  it.each([
    ['apiBaseUrl', 'API'],
    ['oauthBaseUrl', 'OAuth'],
  ])(
    'rejects loopback HTTP in %s without the explicit opt-in',
    (key, service) => {
      expect(() =>
        parseConfiguration({
          [key]: 'http://localhost:3002',
          clientId: 'public-client',
          redirectUri: 'app.example.native:/oauth/callback',
        }),
      ).toThrow(
        `The Lunch Money ${service} base URL must use HTTPS unless support-directed loopback HTTP is explicitly enabled.`,
      )
    },
  )

  it.each([
    ['apiBaseUrl', 'API'],
    ['oauthBaseUrl', 'OAuth'],
  ])('rejects remote HTTP in %s with the loopback opt-in', (key, service) => {
    expect(() =>
      parseConfiguration({
        allowLoopbackHttp: true,
        [key]: 'http://api.test',
        clientId: 'public-client',
        redirectUri: 'app.example.native:/oauth/callback',
      }),
    ).toThrow(
      `The Lunch Money ${service} base URL must use HTTPS unless support-directed loopback HTTP is explicitly enabled.`,
    )
  })

  it.each([
    [
      'client ID',
      { apiBaseUrl: 'https://api.test', redirectUri: 'app.example:/callback' },
      'The public OAuth client ID is missing.',
    ],
    [
      'malformed API base URL',
      {
        apiBaseUrl: '[https://api.test](https://api.test)',
        clientId: 'x',
        redirectUri: 'app.example:/callback',
      },
      'The Lunch Money API base URL must be an absolute HTTPS URL.',
    ],
    [
      'HTTP API base URL',
      {
        apiBaseUrl: 'http://api.test',
        clientId: 'x',
        redirectUri: 'app.example:/callback',
      },
      'The Lunch Money API base URL must use HTTPS unless support-directed loopback HTTP is explicitly enabled.',
    ],
    [
      'redirect URI',
      { apiBaseUrl: 'https://api.test', clientId: 'x' },
      'The OAuth redirect URI is missing.',
    ],
    [
      'HTTPS redirect URI',
      {
        apiBaseUrl: 'https://api.test',
        clientId: 'x',
        redirectUri: 'https://example.test/callback',
      },
      'The OAuth redirect URI must use the registered native custom scheme, not HTTP or HTTPS.',
    ],
  ])(
    'reports the invalid %s without echoing its value',
    (_, input, message) => {
      expect(() => parseConfiguration(input)).toThrow(message)
    },
  )
})
