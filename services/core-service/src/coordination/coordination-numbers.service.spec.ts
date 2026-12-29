import { CoordinationNumbersService } from './coordination-numbers.service';

describe('CoordinationNumbersService', () => {
  it('เปิด Ticket จาก Call log ได้เลขครบสองใบก่อนบันทึก', async () => {
    const next = jest.fn((docType: string) => Promise.resolve(`${docType}-1`));
    const service = new CoordinationNumbersService({ next } as never);

    await expect(service.callLogWithTicket('osd')).resolves.toEqual({
      callLogNo: 'CALL_LOG-1',
      ticketNo: 'TICKET-1',
    });
    expect(next.mock.calls).toEqual([
      ['CALL_LOG', 'osd'],
      ['TICKET', 'osd'],
    ]);
  });
});
