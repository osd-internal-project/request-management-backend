import { AppError } from '@request-management/share';
import { FileRegistry, type StoredUpload } from './file-registry.service';

const NEW_FILE = {
  companyId: 'osd',
  group: 'REQUEST',
  sourceId: 'r1',
  storageKey: 'requests/r1/f1/a.pdf',
  fileName: 'a.pdf',
  mimeType: 'application/pdf',
  content: Buffer.from('hello'),
  uploadedBy: 'u1',
};

function setup(issueUnused: jest.Mock, stillUsed = false) {
  const files = {
    count: jest.fn(() => Promise.resolve(0)),
    create: jest.fn(() => Promise.resolve()),
    numbersOf: jest.fn(() =>
      Promise.resolve(new Map([[NEW_FILE.storageKey, 'REQF-1']])),
    ),
    markDeleted: jest.fn(() => Promise.resolve('REQF-1')),
    stillUsed: jest.fn(() => Promise.resolve(stillUsed)),
  };
  const storage = { put: jest.fn(() => Promise.resolve()) };
  const registry = new FileRegistry({ issueUnused } as never, files as never);
  return { files, storage, registry };
}

const fails = (code: 'RUN_NUMBER_NOT_CONFIGURED' | 'UNKNOWN') =>
  jest.fn(() => Promise.reject(new AppError(code, 'พัง')));

describe('เลขของไฟล์แนบ', () => {
  it('ขอเลขของกลุ่มเจ้าของ เก็บไฟล์ แล้วลงทะเบียนด้วยเลขนั้น', async () => {
    const issue = jest.fn(() => Promise.resolve('REQF-1'));
    const { registry, storage, files } = setup(issue);

    const stored = await registry.store(storage as never, NEW_FILE);
    await registry.register(stored);

    expect(issue).toHaveBeenCalledWith(
      expect.objectContaining({
        companyId: 'osd',
        docType: 'FILE',
        scopeKey: 'REQUEST',
      }),
      expect.any(Function),
    );
    expect(storage.put).toHaveBeenCalledWith(
      NEW_FILE.storageKey,
      NEW_FILE.content,
      { contentType: 'application/pdf', size: 5 },
    );
    expect(files.create).toHaveBeenCalledWith(
      {
        data: expect.objectContaining({
          fileNo: 'REQF-1',
          sourceType: 'REQUEST',
          sourceId: 'r1',
          sizeBytes: 5,
        }) as unknown,
      },
      undefined,
    );
  });

  it('ยังไม่ตั้งรูปแบบ = เก็บไฟล์ได้ ไม่มีเลข และไม่ลงทะเบียน', async () => {
    const { registry, storage, files } = setup(
      fails('RUN_NUMBER_NOT_CONFIGURED'),
    );

    const stored = await registry.store(storage as never, NEW_FILE);
    await registry.register(stored);

    expect(stored.fileNo).toBeNull();
    expect(storage.put).toHaveBeenCalled();
    expect(files.create).not.toHaveBeenCalled();
  });

  it('ปัญหาอื่นต้องเห็นเป็น error และไม่เหลือไฟล์ค้างใน storage', async () => {
    const { registry, storage } = setup(fails('UNKNOWN'));

    await expect(
      registry.store(storage as never, NEW_FILE),
    ).rejects.toMatchObject({ code: 'UNKNOWN' });
    expect(storage.put).not.toHaveBeenCalled();
  });

  it('ไฟล์ที่ไม่มีใครส่งซ้ำได้ ต้องถูกเก็บแม้ขอเลขไม่ได้', async () => {
    const { registry, storage } = setup(fails('UNKNOWN'));

    const stored: StoredUpload = await registry.store(
      storage as never,
      NEW_FILE,
      { numberOptional: true },
    );
    expect(stored.fileNo).toBeNull();
    expect(storage.put).toHaveBeenCalled();
  });

  it('ไฟล์ที่ยังมีแถวอื่นใช้อยู่ ไม่ถูกทำเครื่องหมายว่าลบ', async () => {
    const shared = setup(jest.fn(), true);
    await expect(
      shared.registry.markDeleted('osd', NEW_FILE.storageKey, {
        sharedIn: 'solutionFile',
      }),
    ).resolves.toBe('REQF-1');
    expect(shared.files.markDeleted).not.toHaveBeenCalled();

    const last = setup(jest.fn(), false);
    await last.registry.markDeleted('osd', NEW_FILE.storageKey, {
      sharedIn: 'solutionFile',
    });
    expect(last.files.markDeleted).toHaveBeenCalled();
  });
});
