// ARU-225 QA: source scans for the two mistakes a colour split invites. `colors.primary` is now the dark amber TEXT
// colour, so it must not be a fill (that would draw a dark amber button), and nothing white may sit on the yellow fill.
import { colors } from '@/lib/theme';

type Fs = {
  readFileSync: (file: string, encoding: 'utf8') => string;
  readdirSync: (dir: string) => string[];
  statSync: (file: string) => { isDirectory: () => boolean };
};
const fs = jest.requireActual<Fs>('fs');
const path = jest.requireActual<{ join: (...parts: string[]) => string }>('path');

function sourceFiles(dir: string): string[] {
  return fs.readdirSync(dir).flatMap((name) => {
    const file = path.join(dir, name);
    return fs.statSync(file).isDirectory() ? sourceFiles(file) : [file];
  });
}

/** Every line of `src/` (theme file excluded) that matches, as "file:line: text". */
function linesMatching(pattern: RegExp): string[] {
  return sourceFiles('src')
    .filter((file) => /\.tsx?$/.test(file) && !/lib[\\/]theme\.ts$/.test(file))
    .flatMap((file) =>
      fs
        .readFileSync(file, 'utf8')
        .split('\n')
        .map((text, i) => ({ text, where: `${file.split(/[\\/]/).join('/')}:${i + 1}` }))
        .filter(({ text }) => pattern.test(text))
        .map(({ text, where }) => `${where}: ${text.trim()}`),
    );
}

describe('ARU-225 QA: fills and what is drawn on them', () => {
  it('AC 1 / AC 3: the dark amber text colour is a fill only on the selected radio dot', () => {
    const fills = linesMatching(/(backgroundColor|\bbg)\s*[:=][^,}]*colors\.primary\b(?!Fill|Soft)/);
    expect(fills).toHaveLength(1);
    expect(fills[0]).toContain('src/components/MaterialFileFields.tsx');
    expect(fills[0]).toContain('dotOn');
  });

  it('AC 1: the yellow fill is used in exactly the four filled controls, each with the dark onPrimary colour', () => {
    const fillFiles = [...new Set(linesMatching(/colors\.primaryFill\b/).map((line) => line.split(':')[0]))].sort();
    expect(fillFiles).toEqual(['src/components/Accountant.tsx', 'src/components/ChatView.tsx', 'src/components/ui.tsx']);
    const onFillFiles = [...new Set(linesMatching(/colors\.onPrimary\b/).map((line) => line.split(':')[0]))].sort();
    expect(onFillFiles).toEqual(fillFiles);
    expect(colors.onPrimary).toBe('#1B1E28');
  });

  it('AC 1 / AC 11: white is left only on photo overlays (dark scrim) and the switch knob, never on the theme fill', () => {
    const whites = linesMatching(/['"](#fff|#ffffff|white)['"]/i).map((line) => line.split(':')[0]);
    expect([...new Set(whites)].sort()).toEqual([
      'src/app/homework/new.tsx', // remove-photo ✕ on rgba(0,0,0,0.6)
      'src/components/PhotoPreview.tsx', // photo preview on black
      'src/components/ui.tsx', // ThemedSwitch thumbColor
    ]);
    expect(linesMatching(/['"](#fff|#ffffff|white)['"]/i).filter((line) => line.startsWith('src/components/ui.tsx'))).toEqual([
      expect.stringContaining('thumbColor="#FFFFFF"'),
    ]);
  });

  it('AC 5 / AC 6: the brick text colour is never a border or a fill (borders use dangerBorder, fills dangerSoft)', () => {
    expect(linesMatching(/(border\w*Color|backgroundColor)\s*[:=][^,}]*colors\.danger\b(?!Soft|Border)/)).toEqual([]);
  });
});
