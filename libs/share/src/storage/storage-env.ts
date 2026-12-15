import type { S3Options } from './object-storage';

type Env = Readonly<Record<string, string | undefined>>;

/** `S3_*` first, then the older `MINIO_*` names, so an env written with either still connects. */
function read(env: Env, name: string, oldName: string): string | undefined {
  return env[name] || env[oldName] || undefined;
}

/** Connection values for any S3-compatible store (Huawei OBS on prod, MinIO in dev). */
export function s3OptionsFromEnv(env: Env = process.env): S3Options {
  return {
    endPoint: read(env, 'S3_ENDPOINT', 'MINIO_ENDPOINT') ?? '',
    port: Number(read(env, 'S3_PORT', 'MINIO_PORT') ?? 443),
    useSSL: read(env, 'S3_USE_SSL', 'MINIO_USE_SSL') !== 'false',
    accessKey: read(env, 'S3_ACCESS_KEY', 'MINIO_ACCESSKEY') ?? '',
    secretKey: read(env, 'S3_SECRET_KEY', 'MINIO_SECRETKEY') ?? '',
    bucket: read(env, 'S3_BUCKET', 'MINIO_BUCKET') ?? '',
    region: read(env, 'S3_REGION', 'MINIO_REGION'),
    // Unset keeps the minio client's own default (path style); Huawei OBS needs `false`.
    pathStyle: read(env, 'S3_PATH_STYLE', 'MINIO_PATH_STYLE') !== 'false',
  };
}

/** Whether an endpoint is set under either name. */
export function storageEndpointSet(env: Env = process.env): boolean {
  return Boolean(read(env, 'S3_ENDPOINT', 'MINIO_ENDPOINT'));
}
