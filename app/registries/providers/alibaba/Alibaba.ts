import { HttpRequestOptions } from '../../../http/client';
import DockerRegistryV2 from '../../DockerRegistryV2';
import { ContainerImage } from '../../../model/container';
import { AnySchema } from 'joi';

/**
 * Alibaba Cloud Container Registry (ACR / Aliyun) integration.
 *
 * ACR advertises its Bearer token endpoint through the `WWW-Authenticate`
 * header (e.g. `Bearer realm="https://dockerauth.cn-hangzhou.aliyuncs.com/auth"`).
 * The handshake and token cache live in `DockerRegistryV2.getBearerToken`, so
 * this provider only derives the registry API base from the image and wires the
 * result into the request options. Any failure degrades to `super.authenticate`
 * (Basic or unauthenticated) instead of breaking the watcher.
 *
 * Fork note: `registryPattern` stays stricter than upstream (`[\w-]+\.` per
 * label) so hosts like `evilaliyuncs.com` cannot be coerced into ACR.
 */
class Alibaba extends DockerRegistryV2 {
    protected registryPattern = /^(?:[\w-]+\.)*aliyuncs\.com$/;

    getConfigurationSchema(): AnySchema {
        return this.joi.alternatives([
            this.joi.string().allow(''),
            this.joi.object().keys({
                username: this.joi.string(),
                password: this.joi.string(),
                token: this.joi.string(),
                auth: this.joi.string(),
            }),
        ]);
    }

    /**
     * Derive the registry API origin (e.g. `https://registry.cn-hangzhou.aliyuncs.com`)
     * from the image. `normalizeImage()` stores the base with a `/v2` suffix, so
     * it has to be stripped because `getBearerChallenge()` appends `/v2/` itself.
     */
    private getRegistryApiBase(image: ContainerImage): string {
        const url = String((image as any)?.registry?.url || '').trim();
        if (!url) {
            return '';
        }
        let normalized = url;
        if (
            !normalized.startsWith('http://') &&
            !normalized.startsWith('https://')
        ) {
            normalized = `https://${normalized}`;
        }
        try {
            return new URL(normalized).origin;
        } catch {
            return '';
        }
    }

    async authenticate(
        image: ContainerImage,
        requestOptions: HttpRequestOptions,
    ): Promise<HttpRequestOptions> {
        // A pre-issued Bearer token can be supplied directly via the `token`
        // configuration field (upstream 9.7.0, fixes #1519). When no Basic
        // credentials are configured, use it verbatim instead of performing
        // the challenge/token exchange.
        const credentials = this.getAuthCredentials();
        if (this.configuration?.token && !credentials) {
            return this.authenticateBearer(
                requestOptions,
                this.configuration.token,
            );
        }

        const registryUrl = this.getRegistryApiBase(image);

        if (!registryUrl) {
            // Missing image/registry URL: degrade to the generic provider
            // (Basic if credentials are configured, else unauthenticated).
            return super.authenticate(image, requestOptions);
        }

        try {
            // `getBearerToken` returns the cached token first and only probes
            // the registry for a challenge on a cache miss.
            const token = await this.getBearerToken(
                image,
                registryUrl,
                credentials,
            );
            if (!token) {
                return super.authenticate(image, requestOptions);
            }
            return this.authenticateBearer(requestOptions, token);
        } catch (e) {
            // Degrade to the previous behaviour instead of breaking the watcher.
            this.log.warn(
                `Unable to get an Alibaba Bearer token for ${image?.name} (${
                    (e as any).message
                }) => falling back to basic authentication`,
            );
            return super.authenticate(image, requestOptions);
        }
    }
}

export default Alibaba;
