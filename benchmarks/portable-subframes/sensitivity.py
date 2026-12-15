# Sensitivity check only. Copy the trusted scripts, keeping the original
# 1/16-frame reports and source hashes intact. Refuse any unexpected text.
from pathlib import Path
from shutil import copyfile

prior = Path('benchmarks/portable-subframes')
target = Path('benchmarks/portable-64')
target.mkdir()
copyfile(prior / 'METHOD.md', target / 'METHOD.md')
with (target / 'METHOD.md').open('a') as stream:
    stream.write('\nSensitivity check only. Sample all ten sign tracks before recolor at 1/64-frame.\n')
for file in ('run.mjs', 'readback.py'):
    src = (prior / file).read_text()
    for needle in ('48 * 16', 'i / 16', 'i % 16'):
        assert needle in src
        src = src.replace(needle, needle.replace('16', '64'))
    if file == 'readback.py':
        assert 'scene.frame_set(i // 16, subframe=(i % 64) / 16)' in src
        src = src.replace('scene.frame_set(i // 16, subframe=(i % 64) / 16)',
                          'scene.frame_set(i // 64, subframe=(i % 64) / 64)')
    else:
        assert 'for (const task of designs())' in src
        src = src.replace('for (const task of designs())', "for (const task of designs().filter(t => t.id === 'signal'))")
        src = src.replace('report.cases.length, 6', 'report.cases.length, 2')
    (target / file).write_text(src)
