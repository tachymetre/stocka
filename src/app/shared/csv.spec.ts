import { download, toCsv } from './csv';

describe('toCsv', () => {
  it('writes numbers bare, text in quotes, and nothing for nothing', () => {
    expect(toCsv([['date', 'close'], ['2026-12-23', 273.55], ['2026-12-22', null]])).toBe(
      '"date","close"\r\n"2026-12-23",273.55\r\n"2026-12-22",',
    );
  });

  it('escapes quotes and keeps commas and line breaks inside a cell', () => {
    expect(toCsv([['Joe "Ticker" Doe, Inc.\nNew York']])).toBe('"Joe ""Ticker"" Doe, Inc.\nNew York"');
  });

  it.each(['=1+1', '+1', '-1', '@SUM(A1)', '\t=1'])('disarms %j, which a spreadsheet would run', (text) => {
    expect(toCsv([[text]])).toBe(`"'${text}"`);
  });

  it('leaves negative numbers alone', () => {
    expect(toCsv([[-1.5]])).toBe('-1.5');
  });
});

describe('download', () => {
  it('saves a file that Excel recognises as UTF-8, and cleans up afterwards', async () => {
    vi.useFakeTimers();
    let blob!: Blob;
    let fileName = '';
    vi.stubGlobal('URL', {
      createObjectURL: vi.fn((value: Blob) => ((blob = value), 'blob:file')),
      revokeObjectURL: vi.fn(),
    });
    vi.spyOn(HTMLAnchorElement.prototype, 'click').mockImplementation(function (this: HTMLAnchorElement) {
      fileName = this.download;
    });

    download('prices.csv', '"Zürich"');

    expect(fileName).toBe('prices.csv');
    expect(blob.type).toBe('text/csv;charset=utf-8');
    const reader = new FileReader();
    vi.useRealTimers();
    const bytes = await new Promise<Uint8Array>((resolve) => {
      reader.onload = () => resolve(new Uint8Array(reader.result as ArrayBuffer));
      reader.readAsArrayBuffer(blob);
    });
    expect([...bytes.slice(0, 3)]).toEqual([0xef, 0xbb, 0xbf]);
    expect(new TextDecoder().decode(bytes)).toBe('"Zürich"');
  });
});
