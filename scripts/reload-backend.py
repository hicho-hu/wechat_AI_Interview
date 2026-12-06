"""Restart only the known local API; optionally change its listening interface."""
from pathlib import Path
import argparse
import json
import os
import signal
import shlex
import subprocess
import time
import urllib.request

root = Path('/Users/huichao/PycharmProjects/AI_Interview')
parser = argparse.ArgumentParser()
parser.add_argument('--host', help='Listening interface, e.g. 0.0.0.0 for LAN debugging')
args = parser.parse_args()
state_path = root / 'var/run/services.json'
state = json.loads(state_path.read_text())
pid = state['api']['pid']
command = subprocess.check_output(['ps', '-p', str(pid), '-o', 'command='], text=True)
assert str(root / '.venv/bin/python') in command and 'uvicorn app.main:app' in command, 'API process identity changed; refusing restart'
command_parts = shlex.split(command)
current_host = command_parts[command_parts.index('--host') + 1] if '--host' in command_parts else '127.0.0.1'
listen_host = args.host or current_host
os.kill(pid, signal.SIGTERM)
for _ in range(50):
    check = subprocess.run(['ps', '-p', str(pid), '-o', 'stat='], capture_output=True, text=True)
    if check.returncode or check.stdout.strip().startswith('Z'):
        break
    time.sleep(0.2)
else:
    raise SystemExit('API did not stop; no forced termination attempted')
with (root / 'var/logs/api.log').open('ab') as log:
    process = subprocess.Popen([str(root / '.venv/bin/python'), '-m', 'uvicorn', 'app.main:app', '--host', listen_host, '--port', '8000', '--log-level', 'info'], cwd=root, stdout=log, stderr=log, start_new_session=True)
state['api']['pid'] = process.pid
state['api']['status'] = 'started'
state_path.write_text(json.dumps(state, ensure_ascii=False, indent=2) + '\n')
for _ in range(50):
    try:
        with urllib.request.urlopen('http://localhost:8000/openapi.json', timeout=2) as response:
            schema = json.load(response)
        if '/api/v1/media/{asset_id}/direct-upload-url' in schema['paths']:
            print(f'API reloaded, PID {process.pid}, host {listen_host}; mini program upload route is available.')
            break
    except OSError:
        pass
    time.sleep(0.4)
else:
    raise SystemExit('API restart did not become ready; see var/logs/api.log')
