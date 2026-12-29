// Offline regression tests. Run with node tests/reader-lines.cjs.
'use strict';
const assert = require('node:assert/strict');
const fs = require('node:fs');
const path = require('node:path');
const vm = require('node:vm');
const test = require('node:test');

const scope = { Components: { utils: { cloneInto: data => ({ ...data }) } } };
vm.runInNewContext(fs.readFileSync(path.join(__dirname, '../xpi/readertext.js'), 'utf8'), scope);

// Reproduce the character and whitespace fields of the native PDF worker.
function run(text, x, y, { size = 11, width, line = true, para = false, gap = false } = {}) {
  const chars = [];
  const advance = width ? width / text.length : size * .49;
  for (const c of text) {
    if (c === ' ') chars.at(-1).spaceAfter = true;
    else chars.push({ c, baseline: y, rect: [x, y - 2, x + advance, y + size - 2], fontSize: size });
    x += advance;
  }
  Object.assign(chars.at(-1), { lineBreakAfter: line, paragraphBreakAfter: para, spaceAfter: gap });
  return chars;
}

async function extract(chars, cached = true) {
  const data = { chars, viewBox: [0, 0, 612, 792] };
  const pdfDocument = {
    numPages: 1,
    async getPageData({ pageIndex }) {
      assert.equal(pageIndex, 0);
      return data;
    },
  };
  const view = {
    _iframeWindow: { PDFViewerApplication: { pdfDocument } },
    _pdfPages: cached ? [data] : [],
  };
  const reader = { _internalReader: { _primaryView: view } };
  return Array.from(await scope.ReaderText.paragraphs(reader, 0));
}

function manuscript(separate) {
  const lines = [
    'Abstract', '',
    'The published article describes a reproducible pattern of cell-type-',
    'specific expression across the sampled tissues. The authors also report cis-',
    'regulatory signatures in the text, with a short description of how the data',
    'were presented in the paper.', '',
    '2024 was the first year covered in the review. The same authors discussed',
    '35 other articles in the follow-up survey.', '',
    'Key words',
    'Arabidopsis thaliana, cell-type-specific expression, gene regulation, plant',
    'development', '',
  ];
  const numbers = [], content = [], joined = [];
  lines.forEach((text, index) => {
    const y = 710 - 25 * index;
    const n = String((separate ? 97 : 33) + index);
    const digits = run(n, 64 - n.length * 5.5, y, {
      width: n.length * 5.5, line: separate || !text, gap: !separate && !!text,
    });
    const body = text ? run(text, separate ? 92 : 78, y, {
      // A large baseline distance can make every row a native paragraph.
      width: text.length > 54 ? 448 : undefined, para: true,
    }) : [];
    joined.push(...digits, ...body);
    numbers.push(...digits);
    content.push(...body);
  });
  const footer = run('3', 303, 16);
  return separate ? [...numbers, ...content, ...footer] : [...joined, ...footer];
}

for (const separate of [false, true]) {
  test(separate ? 'detached gutter spanning 99 to 100' : 'inline gutter with numbered blank rows', async () => {
    const chars = manuscript(separate);
    const snapshot = structuredClone(chars);
    const paragraphs = await extract(chars, !separate);
    assert.deepEqual(paragraphs, [
      'Abstract',
      'The published article describes a reproducible pattern of cell-type-specific expression across the sampled tissues. The authors also report cis-regulatory signatures in the text, with a short description of how the data were presented in the paper.',
      '2024 was the first year covered in the review. The same authors discussed 35 other articles in the follow-up survey.',
      'Key words',
      'Arabidopsis thaliana, cell-type-specific expression, gene regulation, plant development',
    ]);
    assert.deepEqual(chars, snapshot, 'the PDF viewer owns these characters');
  });
}

test('soft hyphens, wrapped words and compound identifiers', async () => {
  const rows = [
    'The first section of this paper was divided into sev-',
    'eral paragraphs to present an overview of the litera\u00ad',
    'ture. The final lines discuss how to display H2B-',
    'YFP and other labels in the text.',
  ];
  const chars = rows.flatMap((s, i) => run(s, 66, 705 - i * 15));
  assert.deepEqual(await extract(chars), [
    'The first section of this paper was divided into several paragraphs to present an overview of the literature. The final lines discuss how to display H2B-YFP and other labels in the text.',
  ]);
});

test('line-end dashes on compound terms survive the native ignorable flag', async () => {
  const rows = ['Review of published work on cell-type-', 'specific expression patterns and cis-', 'regulatory elements.'];
  const chars = rows.flatMap((s, i) => {
    const line = run(s, 66, 705 - i * 15);
    if (s.endsWith('-')) line.at(-1).ignorable = true;
    return line;
  });
  assert.deepEqual(await extract(chars), [rows.join('')]);
});

test('two-column content stays in column order despite a shared baseline', async () => {
  const left = ['Left text begins on the first', 'line of this paragraph and', 'ends here.'];
  const right = ['Right text starts with a', 'different topic and', 'ends on the right.'];
  const chars = left.flatMap((text, i) => [
    ...run(text, 52, 690 - 15 * i, { line: false }),
    ...run(right[i], 316, 690 - 15 * i),
  ]);
  assert.deepEqual(await extract(chars), [left.join(' '), right.join(' ')]);
});

test('nonconsecutive counts, consecutive years, numbered references and headings survive', async () => {
  const rows = [
    '3 Results',
    '12 articles included a data supplement.',
    '45 articles included a figure.',
    '21 articles reported both.',
    '2022 Annual report.',
    '2023 Annual report.',
    '2024 Annual report.',
    '2025 Annual report.',
    '2026 Annual report.',
    'References',
    '1. Smith A. Journal of example studies.',
    '2. Chen B. Collected works.',
    '3. Lee C. Follow-up review.',
    '4. Wu D. Selected references.',
    '5. Jones E. Index of publications.',
  ];
  const chars = rows.flatMap((text, i) => run(text, 68, 725 - i * 16, { para: true }));
  assert.equal((await extract(chars)).join(' '), rows.join(' '));
});

test('numbers in the body are not discarded merely for being on separate lines', async () => {
  const rows = ['Table 1', 'Number of papers', '18', '122', '5', '220', '12'];
  const chars = rows.flatMap((s, i) => run(s, 78, 690 - i * 18, { para: true }));
  assert.equal((await extract(chars)).join(' '), rows.join(' '));
});

test('selected text uses verified gutter labels without extending either endpoint', async () => {
  const view = {_iframeWindow:{PDFViewerApplication:{pdfDocument:{numPages:1}}},
    _pdfPages:[{chars:manuscript(false),viewBox:[0,0,612,792]}]};
  const reader={_internalReader:{_primaryView:view}};
  const selected=async text=>Array.from(await scope.ReaderText.selection(reader,0,text));
  assert.deepEqual(await selected('pattern of cell-type-\n36 specific expression across'),
    ['pattern of cell-type-specific expression across']);
  assert.deepEqual(await selected('cis- 37 regulatory signatures in the text'),
    ['cis-regulatory signatures in the text']);
  assert.deepEqual(await selected('43 Key words 44 Arabidopsis thaliana, cell-type-specific expression, gene regulation, plant 45 development'),
    ['Key words','Arabidopsis thaliana, cell-type-specific expression, gene regulation, plant development']);
  assert.deepEqual(await selected('34'),[]);
  assert.deepEqual(await selected('2024 was the first year covered in the review. 35 other articles'),['2024 was the first year covered in the review. 35 other articles']);
});

test('preprint banners and their license lines are excluded near the edge only', async () => {
  const rows = [
    ...run('bioRxiv preprint doi: 10.1101/123. The copyright holder for this preprint',53,764),
    ...run('which was not certified by peer review',53,750),
    ...run('It is made available under a CC-BY 4.0 International license.',53,736),
    ...run('The main article discusses the CC-BY license and cites a bioRxiv preprint.',54,556),
  ];
  assert.deepEqual(await extract(rows),['The main article discusses the CC-BY license and cites a bioRxiv preprint.']);
});

test('keep consecutive citation numbers in a detached list of references', async () => {
  const rows=Array.from({length:6},(_,i)=>[
    ...run(String(i+1),51,610-18*i),
    ...run('Surname et al. A useful title. Example Journal. 2021.',83,610-18*i,{para:true}),
  ]).flat();
  const parts=await extract(rows);
  assert.deepEqual(parts,Array.from({length:6},(_,i)=>(i+1)+' Surname et al. A useful title. Example Journal. 2021.'));
});
