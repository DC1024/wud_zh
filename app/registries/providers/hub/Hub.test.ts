// @ts-nocheck
import Hub from './Hub';
import { HttpError, httpRequest } from '../../../http/client';
import { testRegistryProvider } from '../RegistryTestHelper';

jest.mock('../../../http/client', () => {
    const actual = jest.requireActual('../../../http/client');
    return { ...actual, httpRequest: jest.fn() };
});

const mockedHttpRequest = httpRequest as unknown as jest.Mock;

describe('Docker Hub Registry tests', () => {
    let hub;

    beforeEach(async () => {
        hub = new Hub();
        await hub.register('registry', 'hub', 'test', {});
        jest.clearAllMocks();
    });

    // testRegistryProvider boilerplate handles create instance
    test('should have correct registry url after init', async () => {
        expect(hub.configuration.url).toBe('https://registry-1.docker.io');
    });

    test('should match registry', async () => {
        expect(hub.match('registry-1.docker.io')).toBe(true);
        expect(hub.match('docker.io')).toBe(true);
        expect(hub.match(undefined)).toBe(true);
        expect(hub.match('other.registry.com')).toBe(false);
        expect(hub.match('evildocker.io')).toBe(false);
        expect(hub.match('evil-docker.io')).toBe(false);
        expect(hub.match('dockerXio')).toBe(false);
        expect(hub.match('.docker.io')).toBe(false);
    });

    test('should normalize image name for official images', async () => {
        const image = { name: 'nginx', registry: {} };
        const normalized = hub.normalizeImage(image);
        expect(normalized.name).toBe('library/nginx');
        expect(normalized.registry.url).toBe('https://registry-1.docker.io/v2');
    });

    test('should not normalize image name for user images', async () => {
        const image = { name: 'user/nginx', registry: {} };
        const normalized = hub.normalizeImage(image);
        expect(normalized.name).toBe('user/nginx');
        expect(normalized.registry.url).toBe('https://registry-1.docker.io/v2');
    });

    test('should mask configuration with token', async () => {
        hub.configuration = { login: 'testuser', token: 'secret_token' };
        const masked = hub.maskConfiguration();
        expect(masked.login).toBe('testuser');
        expect(masked.token).toBe('s**********n');
    });

    test('should mask proxy password in configuration', async () => {
        hub.configuration = {
            login: 'testuser',
            password: 'testpass',
            proxy: 'http://user:supersecret@proxy:8080',
        };
        const masked = hub.maskConfiguration();
        expect(masked.proxy).toBe('http://user:***@proxy:8080/');
    });

    test('should get image full name without registry prefix', async () => {
        const image = {
            name: 'library/nginx',
            registry: { url: 'https://registry-1.docker.io/v2' },
        };
        const fullName = hub.getImageFullName(image, '1.0.0');
        expect(fullName).toBe('nginx:1.0.0');
    });

    test('should get image full name for user images', async () => {
        const image = {
            name: 'user/nginx',
            registry: { url: 'https://registry-1.docker.io/v2' },
        };
        const fullName = hub.getImageFullName(image, '1.0.0');
        expect(fullName).toBe('user/nginx:1.0.0');
    });

    test('should initialize with token as password', async () => {
        const hubWithToken = new Hub();
        await hubWithToken.register('registry', 'hub', 'test', {
            token: 'mytoken',
        });
        expect(hubWithToken.configuration.password).toBe('mytoken');
    });

    test('should authenticate with credentials', async () => {
        httpRequest.mockResolvedValue({ data: { token: 'auth-token' } });

        hub.getAuthCredentials = jest.fn().mockReturnValue('base64credentials');

        const image = { name: 'library/nginx' };
        const requestOptions = { headers: {} };

        const result = await hub.authenticate(image, requestOptions);

        expect(httpRequest).toHaveBeenCalledWith({
            method: 'GET',
            url: 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/nginx:pull&grant_type=password',
            headers: {
                Accept: 'application/json',
                'User-Agent': expect.stringMatching(/^wud\/.+/),
                Authorization: 'Basic base64credentials',
            },
        });
        expect(result.headers.Authorization).toBe('Bearer auth-token');
    });

    test('should authenticate without credentials', async () => {
        httpRequest.mockResolvedValue({ data: { token: 'public-token' } });

        hub.getAuthCredentials = jest.fn().mockReturnValue(null);

        const image = { name: 'library/nginx' };
        const requestOptions = { headers: {} };

        const result = await hub.authenticate(image, requestOptions);

        expect(httpRequest).toHaveBeenCalledWith({
            method: 'GET',
            url: 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/nginx:pull&grant_type=password',
            headers: {
                Accept: 'application/json',
                'User-Agent': expect.stringMatching(/^wud\/.+/),
            },
        });
        expect(result.headers.Authorization).toBe('Bearer public-token');
    });

    test('should authenticate with proxy configured', async () => {
        httpRequest.mockResolvedValue({ data: { token: 'proxy-token' } });

        hub.configuration.proxy = 'http://hub-proxy:3128';
        hub.getAuthCredentials = jest.fn().mockReturnValue(null);

        const image = { name: 'library/nginx' };
        const requestOptions = { headers: {} };

        const result = await hub.authenticate(image, requestOptions);

        expect(httpRequest).toHaveBeenCalledWith(
            expect.objectContaining({
                method: 'GET',
                url: 'https://auth.docker.io/token?service=registry.docker.io&scope=repository:library/nginx:pull&grant_type=password',
                proxy: 'http://hub-proxy:3128',
            }),
        );
        expect(result.headers.Authorization).toBe('Bearer proxy-token');
    });

    // testRegistryProvider boilerplate handles validate string configuration
    test('should validate object configuration with auth', async () => {
        const config = {
            login: 'user',
            password: 'pass',
            auth: Buffer.from('user:pass').toString('base64'),
        };
        expect(() => hub.validateConfiguration(config)).not.toThrow();
    });

    test('should mask all configuration fields', async () => {
        hub.configuration = {
            url: 'https://registry-1.docker.io',
            login: 'testuser',
            password: 'testpass',
            token: 'testtoken',
            auth: 'dGVzdDp0ZXN0',
        };
        const masked = hub.maskConfiguration();
        expect(masked).toEqual({
            url: 'https://registry-1.docker.io',
            login: 'testuser',
            password: 't******s',
            token: 't*******n',
            auth: 'd**********0',
        });
    });

    describe('shouldWatchDigest', () => {
        test('should return false without label or config', () => {
            const result = hub.shouldWatchDigest(undefined, 'library/nginx');
            expect(result).toBe(false);
        });

        test('should return true when label is true (semver flag handled upstream)', () => {
            const result = hub.shouldWatchDigest('true', 'library/nginx');
            expect(result).toBe(true);
        });

        test('should return false for non-semver without label (throttling protection)', () => {
            const result = hub.shouldWatchDigest(undefined, 'library/nginx');
            expect(result).toBe(false);
        });

        test('should return true when label is true (non-semver)', () => {
            const result = hub.shouldWatchDigest('true', 'library/nginx');
            expect(result).toBe(true);
        });

        test('should return true when watchdigest config is true', async () => {
            const hubWithWatchDigest = new Hub();
            await hubWithWatchDigest.register('registry', 'hub', 'test', {
                watchdigest: true,
            });
            const result = hubWithWatchDigest.shouldWatchDigest(
                undefined,
                'library/nginx',
            );
            expect(result).toBe(true);
        });

        test('should return false when label is false despite watchdigest config', async () => {
            const hubWithWatchDigest = new Hub();
            await hubWithWatchDigest.register('registry', 'hub', 'test', {
                watchdigest: true,
            });
            const result = hubWithWatchDigest.shouldWatchDigest(
                'false',
                'library/nginx',
            );
            expect(result).toBe(false);
        });

        test('should return watchDigestDefault if no label and no watchdigest config', () => {
            expect(
                hub.shouldWatchDigest(undefined, 'library/nginx', false),
            ).toBe(false);
            expect(
                hub.shouldWatchDigest(undefined, 'library/nginx', true),
            ).toBe(true);
        });

        test('should prefer watchdigest config over watchDigestDefault', async () => {
            const hubWithWatchDigest = new Hub();
            await hubWithWatchDigest.register('registry', 'hub', 'test', {
                watchdigest: false,
            });
            expect(
                hubWithWatchDigest.shouldWatchDigest(
                    undefined,
                    'library/nginx',
                    true,
                ),
            ).toBe(false);
        });

        test('should log warning when watching digest without suppressdigestwatchwarning', async () => {
            const hubWithWatchDigest = new Hub();
            await hubWithWatchDigest.register('registry', 'hub', 'test', {
                watchdigest: true,
            });
            const mockWarn = jest.fn();
            hubWithWatchDigest.log = { warn: mockWarn };

            hubWithWatchDigest.shouldWatchDigest(undefined, 'library/nginx');

            expect(mockWarn).toHaveBeenCalledWith(
                expect.stringContaining('throttled requests'),
            );
        });

        test('should not log warning when suppressdigestwatchwarning is true', async () => {
            const hubWithWatchDigest = new Hub();
            await hubWithWatchDigest.register('registry', 'hub', 'test', {
                watchdigest: true,
                suppressdigestwatchwarning: true,
            });
            const mockWarn = jest.fn();
            hubWithWatchDigest.log = { warn: mockWarn };

            hubWithWatchDigest.shouldWatchDigest(undefined, 'library/nginx');

            expect(mockWarn).not.toHaveBeenCalled();
        });
    });

    describe('mirror configuration', () => {
        const httpError = (status: number, www?: string) =>
            new HttpError({
                status,
                statusText: status === 401 ? 'Unauthorized' : 'Error',
                headers: new Headers(
                    www ? { 'www-authenticate': www } : undefined,
                ),
                data: undefined,
                url: 'https://mirror.example.com/v2/',
            });

        const ok = (data?: unknown) => ({
            status: 200,
            headers: new Headers(),
            ...(data !== undefined ? { data } : {}),
        });

        test('should auto-discover a custom mirror without authurl (probe /v2/, no Bearer realm => anonymous)', async () => {
            mockedHttpRequest.mockReset();
            // Anonymous mirror: /v2/ returns no WWW-Authenticate header.
            mockedHttpRequest.mockResolvedValue(ok());

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://docker.1panel.live',
            });

            // Default Hub token endpoint must NOT be used for a custom mirror.
            expect(mirror.configuration.url).toBe('https://docker.1panel.live');
            expect(mirror.configuration.authurl).toBeUndefined();
            // `service` defaults to the mirror host when not explicitly set.
            expect(mirror.configuration.service).toBe('docker.1panel.live');

            mirror.getAuthCredentials = jest.fn().mockReturnValue(null);
            const image = { name: 'library/nginx' };
            const requestOptions = { headers: {} };

            const result = await mirror.authenticate(image, requestOptions);

            // The mirror was probed for its Bearer realm (200 => no challenge).
            expect(mockedHttpRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    method: 'GET',
                    url: 'https://docker.1panel.live/v2/',
                    timeout: expect.any(Number),
                }),
            );
            // No Bearer realm advertised => treated as anonymous.
            expect(result.headers.Authorization).toBeUndefined();
        });

        test('should auto-discover a Bearer token from a mirror advertising a realm', async () => {
            mockedHttpRequest.mockReset();
            // First call = /v2/ probe challenged with 401 + the Bearer realm
            // (the OCI auth flow expects a 401, not a 200 with a header).
            // Second call = token exchange returning the pull token.
            mockedHttpRequest
                .mockRejectedValueOnce(
                    httpError(
                        401,
                        'Bearer realm="https://m.daocloud.io/auth/token",service="docker.m.daocloud.io"',
                    ),
                )
                .mockResolvedValueOnce(ok({ token: 'daocloud-token' }));

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://docker.m.daocloud.io',
            });
            expect(mirror.configuration.authurl).toBeUndefined();

            mirror.getAuthCredentials = jest.fn().mockReturnValue(null);
            const image = { name: 'library/nginx' };
            const requestOptions = { headers: {} };

            const result = await mirror.authenticate(image, requestOptions);

            expect(mockedHttpRequest).toHaveBeenNthCalledWith(
                1,
                expect.objectContaining({
                    method: 'GET',
                    url: 'https://docker.m.daocloud.io/v2/',
                    timeout: expect.any(Number),
                }),
            );
            expect(mockedHttpRequest).toHaveBeenNthCalledWith(
                2,
                expect.objectContaining({
                    method: 'GET',
                    url: 'https://m.daocloud.io/auth/token?service=docker.m.daocloud.io&scope=repository%3Alibrary%2Fnginx%3Apull',
                    headers: expect.objectContaining({
                        Accept: 'application/json',
                    }),
                }),
            );
            expect(result.headers.Authorization).toBe('Bearer daocloud-token');
        });

        test('should fetch a token from the configured authurl/service for an authenticated mirror', async () => {
            mockedHttpRequest.mockReset();
            mockedHttpRequest.mockResolvedValue(ok({ token: 'mirror-token' }));

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://docker.1panel.live',
                authurl: 'https://docker.1panel.live/token',
                service: 'docker.1panel.live',
            });
            expect(mirror.configuration.authurl).toBe(
                'https://docker.1panel.live/token',
            );

            mirror.getAuthCredentials = jest.fn().mockReturnValue(null);
            const image = { name: 'library/nginx' };
            const requestOptions = { headers: {} };

            const result = await mirror.authenticate(image, requestOptions);

            expect(mockedHttpRequest).toHaveBeenCalledWith({
                method: 'GET',
                url: 'https://docker.1panel.live/token?service=docker.1panel.live&scope=repository:library/nginx:pull&grant_type=password',
                headers: {
                    Accept: 'application/json',
                    'User-Agent': expect.stringMatching(/^wud\/.+/),
                },
            });
            expect(result.headers.Authorization).toBe('Bearer mirror-token');
        });

        test('should strip the mirror host from the image full name', async () => {
            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://docker.1panel.live',
            });
            const image = {
                name: 'library/nginx',
                registry: { url: 'https://docker.1panel.live/v2' },
            };
            expect(mirror.getImageFullName(image, '1.21.0')).toBe(
                'nginx:1.21.0',
            );
        });

        test('should fail over to the next mirror when the first one fails', async () => {
            mockedHttpRequest.mockReset();
            // Mirror 1: anonymous /v2/ probe succeeds (no realm) but the
            // manifest call fails with 401. Mirror 2: succeeds.
            mockedHttpRequest
                .mockResolvedValueOnce(ok()) // probe mirror1 /v2/
                .mockRejectedValueOnce(httpError(401)) // mirror1 manifest
                .mockResolvedValueOnce(ok()) // probe mirror2 /v2/
                .mockResolvedValueOnce(ok({ name: 'nginx', tags: ['latest'] })); // mirror2 manifest

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://bad.example.com,https://good.example.com',
            });
            // First mirror is the registry base.
            expect(mirror.configuration.url).toBe('https://bad.example.com');
            const image = {
                name: 'library/nginx',
                registry: { url: 'https://bad.example.com/v2' },
            };

            const tags = await mirror.getTags(image);

            expect(tags).toEqual(['latest']);
            // 4 httpRequest calls total: probe1 + fail1 + probe2 + ok2.
            expect(mockedHttpRequest).toHaveBeenCalledTimes(4);
            // The second attempt must authenticate against the second mirror
            // (the mirror travels through AsyncLocalStorage, not through
            // `configuration.url`).
            expect(mockedHttpRequest).toHaveBeenNthCalledWith(
                3,
                expect.objectContaining({
                    url: 'https://good.example.com/v2/',
                }),
            );
            // The second manifest call targeted the good mirror.
            expect(mockedHttpRequest).toHaveBeenNthCalledWith(
                4,
                expect.objectContaining({
                    url: 'https://good.example.com/v2/library/nginx/tags/list?n=1000',
                }),
            );
        });

        test('should re-throw when every mirror fails', async () => {
            mockedHttpRequest.mockReset();
            mockedHttpRequest
                .mockResolvedValueOnce(ok()) // probe mirror1 anonymous
                .mockRejectedValueOnce(httpError(404)) // mirror1 manifest
                .mockResolvedValueOnce(ok()) // probe mirror2 anonymous
                .mockRejectedValueOnce(httpError(404)); // mirror2 manifest

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://a.example.com,https://b.example.com',
            });
            const image = {
                name: 'library/nginx',
                registry: { url: 'https://a.example.com/v2' },
            };

            await expect(mirror.getTags(image)).rejects.toBeDefined();
        });

        test('should never send Hub credentials to a realm advertised by a mirror', async () => {
            mockedHttpRequest.mockReset();
            mockedHttpRequest
                .mockRejectedValueOnce(
                    httpError(
                        401,
                        'Bearer realm="https://mirror.example.com/token",service="mirror.example.com"',
                    ),
                )
                .mockResolvedValueOnce(ok({ token: 'anon-token' }));

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://mirror.example.com',
            });
            // Docker Hub credentials are configured, but the mirror is a third
            // party: its self-advertised realm must not receive them.
            mirror.getAuthCredentials = jest
                .fn()
                .mockReturnValue('aHViOnBhc3M=');

            const result = await mirror.authenticate(
                { name: 'library/nginx' },
                { headers: {} },
            );

            const tokenRequest = mockedHttpRequest.mock.calls[1][0];
            expect(tokenRequest.url).toContain(
                'https://mirror.example.com/token',
            );
            expect(tokenRequest.headers.Authorization).toBeUndefined();
            expect(result.headers.Authorization).toBe('Bearer anon-token');
        });

        test('should request one token per image scope instead of reusing it across images', async () => {
            mockedHttpRequest.mockReset();
            const requestedScopes = [];
            mockedHttpRequest.mockImplementation(async (config) => {
                const url = String(config.url);
                if (url.endsWith('/v2/')) {
                    throw httpError(
                        401,
                        'Bearer realm="https://auth.example.com/token",service="mirror.example.com"',
                    );
                }
                const scope = new URL(url).searchParams.get('scope');
                requestedScopes.push(scope);
                return ok({ token: `token-for-${scope}` });
            });

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://mirror.example.com',
            });
            mirror.getAuthCredentials = jest.fn().mockReturnValue(null);

            const first = await mirror.authenticate(
                { name: 'library/nginx' },
                { headers: {} },
            );
            const second = await mirror.authenticate(
                { name: 'soulter/astrbot' },
                { headers: {} },
            );

            // A token is scoped to `repository:<image>:pull`: reusing the nginx
            // token for astrbot is what used to answer 401.
            expect(requestedScopes).toEqual([
                'repository:library/nginx:pull',
                'repository:soulter/astrbot:pull',
            ]);
            expect(first.headers.Authorization).toBe(
                'Bearer token-for-repository:library/nginx:pull',
            );
            expect(second.headers.Authorization).toBe(
                'Bearer token-for-repository:soulter/astrbot:pull',
            );
        });

        test('should keep normalizing images against the configured mirror during a failover', async () => {
            mockedHttpRequest.mockReset();

            let release;
            mockedHttpRequest.mockImplementation((config) => {
                const url = String(config.url);
                if (url === 'https://bad.example.com/v2/') {
                    return Promise.resolve(ok());
                }
                if (url === 'https://good.example.com/v2/') {
                    return new Promise((resolve) => {
                        release = () => resolve(ok());
                    });
                }
                return Promise.reject(httpError(404));
            });

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://bad.example.com,https://good.example.com',
            });
            const image = {
                name: 'library/nginx',
                registry: { url: 'https://bad.example.com/v2' },
            };

            const pending = mirror.getTags(image);
            for (let i = 0; i < 200 && !release; i += 1) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
            expect(release).toBeDefined();

            // A failover attempt is in flight, but the provider must still
            // describe the *configured* mirror: `normalizeImage()` writes this
            // value into the container record and `getImageFullName()` derives
            // the reference handed to `docker pull` from it.
            const normalized = mirror.normalizeImage({
                name: 'library/nginx',
                registry: { url: 'docker.io' },
            });
            expect(normalized.registry.url).toBe('https://bad.example.com/v2');
            expect(mirror.configuration.url).toBe('https://bad.example.com');

            release();
            await expect(pending).rejects.toBeDefined();
        });

        test('should not mutate its configuration when concurrent calls fail over', async () => {
            mockedHttpRequest.mockReset();

            // Both calls fail over to the second mirror and park on its probe,
            // so they are genuinely interleaved while the provider is in the
            // middle of an attempt. `configuration.url` is what
            // `normalizeImage()` persists into `image.registry.url` and what
            // `getImageFullName()` uses to build the reference handed to
            // `docker pull`, so any write here is visible to the next scan.
            const parked = [];
            mockedHttpRequest.mockImplementation((config) => {
                const url = String(config.url);
                if (url === 'https://bad.example.com/v2/') {
                    return Promise.resolve(ok());
                }
                if (url === 'https://good.example.com/v2/') {
                    return new Promise((resolve) => {
                        parked.push(() => resolve(ok()));
                    });
                }
                if (url.startsWith('https://bad.example.com/v2/')) {
                    // Delay the second call so the first one is guaranteed to
                    // reach the second mirror (and thus capture the pristine
                    // `configuration.url`) before the second one does.
                    if (url.includes('/library/redis/')) {
                        return new Promise((resolve, reject) => {
                            setTimeout(() => reject(httpError(404)), 10);
                        });
                    }
                    return Promise.reject(httpError(404));
                }
                return Promise.resolve(ok({ name: 'nginx', tags: ['latest'] }));
            });

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://bad.example.com,https://good.example.com',
            });
            const imageA = {
                name: 'library/nginx',
                registry: { url: 'https://bad.example.com/v2' },
            };
            const imageB = {
                name: 'library/redis',
                registry: { url: 'https://bad.example.com/v2' },
            };

            const first = mirror.getTags(imageA);
            const second = mirror.getTags(imageB);

            for (let i = 0; i < 200 && parked.length < 2; i += 1) {
                // eslint-disable-next-line no-await-in-loop
                await new Promise((resolve) => setTimeout(resolve, 0));
            }
            expect(parked).toHaveLength(2);

            parked[0]();
            await new Promise((resolve) => setTimeout(resolve, 0));
            parked[1]();

            await expect(first).resolves.toEqual(['latest']);
            await expect(second).resolves.toEqual(['latest']);

            // The mirror in effect is carried through AsyncLocalStorage, so the
            // provider configuration must be exactly what `init()` left.
            expect(mirror.configuration.url).toBe('https://bad.example.com');
            expect(mirror.configuration.authurl).toBeUndefined();
            expect(mirror.configuration.service).toBe('bad.example.com');
        });

        test('should rewrite the request URL for each mirror from its own base', async () => {
            mockedHttpRequest.mockReset();
            mockedHttpRequest.mockImplementation((config) =>
                String(config.url).endsWith('/v2/')
                    ? Promise.resolve(ok())
                    : Promise.reject(httpError(404)),
            );

            const mirror = new Hub();
            await mirror.register('registry', 'hub', 'test', {
                url: 'https://bad.example.com,https://good.example.com',
            });
            // The image was normalized against a mirror that is no longer the
            // first configured one; failover must not lose the path.
            const image = {
                name: 'library/nginx',
                registry: { url: 'https://legacy.example.com/v2' },
            };

            await expect(mirror.getTags(image)).rejects.toBeDefined();

            expect(mockedHttpRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://bad.example.com/v2/library/nginx/tags/list?n=1000',
                }),
            );
            expect(mockedHttpRequest).toHaveBeenCalledWith(
                expect.objectContaining({
                    url: 'https://good.example.com/v2/library/nginx/tags/list?n=1000',
                }),
            );
        });
    });
});

testRegistryProvider(Hub, { login: 'testuser', token: 'testtoken' });
