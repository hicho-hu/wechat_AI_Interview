"""Install supplied WeChat credentials into ignored backend env files only."""
import argparse
import json
import os
import re
import subprocess
from pathlib import Path

parser = argparse.ArgumentParser()
parser.add_argument('credential_file', type=Path)
args = parser.parse_args()
source = args.credential_file
root = Path('/Users/huichao/PycharmProjects/AI_Interview')
try:
    values = json.loads(source.read_text())
    assert re.fullmatch(r'wx[0-9a-f]{16}', values['WECHAT_APP_ID']), 'Invalid AppID format'
    assert re.fullmatch(r'[0-9a-fA-F]{32}', values['WECHAT_APP_SECRET']), 'Invalid AppSecret format'
    for name in ('.env', '.env.dev'):
        ignored = subprocess.run(['git', 'check-ignore', '-q', name], cwd=root, capture_output=True)
        tracked = subprocess.run(['git', 'ls-files', '--error-unmatch', name], cwd=root, capture_output=True)
        assert ignored.returncode == 0 and tracked.returncode != 0, 'Refusing to write credentials to a tracked/unignored env file'
        target = root / name
        lines = target.read_text().splitlines() if target.exists() else []
        for key, value in values.items():
            assert key in ('WECHAT_APP_ID', 'WECHAT_APP_SECRET')
            pattern = re.compile(r'^\s*(?:export\s+)?' + key + r'\s*=')
            matches = [index for index, line in enumerate(lines) if pattern.match(line)]
            if matches:
                lines[matches[0]] = key + '=' + value
                for index in reversed(matches[1:]):
                    del lines[index]
            else:
                lines.append(key + '=' + value)
        target.write_text('\n'.join(lines) + '\n')
        os.chmod(target, 0o600)
        print(f'Updated ignored backend {name}; credentials are masked.')
finally:
    source.unlink(missing_ok=True)
