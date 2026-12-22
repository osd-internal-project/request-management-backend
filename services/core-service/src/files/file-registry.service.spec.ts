import { AppError } from '@request-management/share';
import { FileRegistry } from './file-registry.service';

function registryWith(issueUnused: jest.Mock) {
  const files = {
    count: jest.fn(() => Promise.resolve(0)),
    create: jest.fn(() => Promise.resolve()),
  };
  return {
    files,
    registry: new FileRegistry({ issueUnused } as never, files as never),
  };
}

const FILE = {
  companyId: 'osd',
  storageKey: 'requests/r1/f1/a.pdf',
  fileName: 'a.pdf',
  mimeType: 'application/pdf',
  sizeBytes: 5,
  sourceType: 'REQUEST',
  sourceId: 'r1',
  uploadedBy: 'u1',
};

describe('เลขของไฟล์แนบ', () => {
  it('ขอเลขของกลุ่มเจ้าของ ด้วยคีย์ของไฟล์นั้น', async () => {
    const issue = jest.fn(() => Promise.resolve('REQF-1'));
    const { registry } = registryWith(issue);

    await expect(registry.issue('osd', 'REQUEST', 'f1')).resolves.toBe(
      'REQF-1',
    );
    expect(issue).toHaveBeenCalledWith(
      {
        companyId: 'osd',
        docType: 'FILE',
        scopeKey: 'REQUEST',
        idempotencyKey: 'file:f1',
      },
      expect.any(Function),
    );
  });

  it('ยังไม่ตั้งรูปแบบ = ไม่มีเลข ไม่ใช่ error และไม่ลงทะเบียน', async () => {
    const { registry, files } = registryWith(
      jest.fn(() =>
        Promise.reject(new AppError('RUN_NUMBER_NOT_CONFIGURED', 'ยังไม่ตั้ง')),
      ),
    );

    await expect(registry.issue('osd', 'REQUEST', 'f1')).resolves.toBeNull();
    await registry.register({} as never, { ...FILE, fileNo: null });
    expect(files.create).not.toHaveBeenCalled();
  });

  it('ปัญหาอื่นต้องเห็นเป็น error ไม่ใช่ไฟล์ที่ไม่มีเลขเงียบ ๆ', async () => {
    const { registry } = registryWith(
      jest.fn(() => Promise.reject(new AppError('UNKNOWN', 'พัง'))),
    );

    await expect(registry.issue('osd', 'REQUEST', 'f1')).rejects.toMatchObject({
      code: 'UNKNOWN',
    });
  });
});
