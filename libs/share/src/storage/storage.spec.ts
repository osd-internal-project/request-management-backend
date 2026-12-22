import { AppError } from '../errors';
import { MemoryStorage } from './memory.storage';
import { S3Storage } from './s3.storage';
import { s3OptionsFromEnv, storageEndpointSet } from './storage-env';
import { createStorage } from './storage.module';

const S3 = {
  endPoint: '127.0.0.1',
  port: 9000,
  useSSL: false,
  accessKey: 'key',
  secretKey: 'secret',
  bucket: 'bucket',
  region: 'ap-southeast-2',
  pathStyle: false,
};

async function readAll(stream: NodeJS.ReadableStream): Promise<Buffer> {
  const chunks: Buffer[] = [];
  for await (const chunk of stream) chunks.push(Buffer.from(chunk));
  return Buffer.concat(chunks);
}

describe('createStorage', () => {
  it('builds S3 storage when every connection value is set', () => {
    expect(createStorage({ mode: 'minio', s3: S3 })).toBeInstanceOf(S3Storage);
  });

  it('treats s3 as the same store as minio', () => {
    expect(createStorage({ mode: 's3', s3: S3 })).toBeInstanceOf(S3Storage);
  });

  it('refuses minio mode with missing values and names them', () => {
    expect(() =>
      createStorage({ mode: 'minio', s3: { ...S3, endPoint: '', bucket: '' } }),
    ).toThrow('endPoint, bucket');
  });

  it('refuses an unknown mode', () => {
    expect(() => createStorage({ mode: 's4', s3: S3 })).toThrow('STORAGE_MODE=s4');
  });


  it('falls back to memory when no options are given', () => {
    expect(createStorage(undefined)).toBeInstanceOf(MemoryStorage);
  });
});

describe('MemoryStorage', () => {
  it('returns the bytes that were put', async () => {
    const storage = new MemoryStorage();
    await storage.put('a/b.txt', Buffer.from('สวัสดี'), { contentType: 'text/plain', size: 18 });

    expect((await readAll(await storage.get('a/b.txt'))).toString()).toBe('สวัสดี');
  });

  it('answers NOT_FOUND for a missing or removed key', async () => {
    const storage = new MemoryStorage();
    await storage.put('k', Buffer.from('x'), { contentType: 'text/plain', size: 1 });
    await storage.remove('k');

    await expect(storage.get('k')).rejects.toMatchObject({ code: 'NOT_FOUND' });
    await expect(storage.get('k')).rejects.toBeInstanceOf(AppError);
  });
});

describe('s3OptionsFromEnv', () => {
  it('reads the S3_* names', () => {
    const options = s3OptionsFromEnv({ S3_ENDPOINT: 'obs.example', S3_BUCKET: 'b', S3_REGION: 'r', S3_PATH_STYLE: 'false' });
    expect(options).toMatchObject({ endPoint: 'obs.example', bucket: 'b', region: 'r', pathStyle: false, port: 443, useSSL: true });
  });

  it('falls back to the MINIO_* names a chart may still set', () => {
    const options = s3OptionsFromEnv({ MINIO_ENDPOINT: 'm', MINIO_ACCESSKEY: 'a', MINIO_SECRETKEY: 's', MINIO_PORT: '9000', MINIO_USE_SSL: 'false' });
    expect(options).toMatchObject({ endPoint: 'm', accessKey: 'a', secretKey: 's', port: 9000, useSSL: false, pathStyle: true });
    expect(storageEndpointSet({ MINIO_ENDPOINT: 'm' })).toBe(true);
  });

  it('prefers S3_* when both are set', () => {
    expect(s3OptionsFromEnv({ S3_BUCKET: 'new', MINIO_BUCKET: 'old' }).bucket).toBe('new');
    expect(storageEndpointSet({})).toBe(false);
  });
});
