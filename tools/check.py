#!/usr/bin/env python3
"""Run stdlib Python checks and real-browser JS/UI tests, without npm or pip."""
import argparse
import json
import os
from pathlib import Path
import secrets
import shutil
import subprocess
import sys
import tempfile
import threading
import time
import unittest

ROOT = Path(__file__).resolve().parents[1]
sys.path.insert(0, str(ROOT))
from serve import AppHandler, create_server


def find_browser(explicit=None):
    if explicit:
        return shutil.which(explicit) or (explicit if Path(explicit).is_file() else None)
    for name in ('google-chrome', 'google-chrome-stable', 'chromium', 'chromium-browser', 'chrome', 'msedge'):
        found = shutil.which(name)
        if found:
            return found
    for path in ('/Applications/Google Chrome.app/Contents/MacOS/Google Chrome',
                 '/Applications/Microsoft Edge.app/Contents/MacOS/Microsoft Edge',
                 r'C:\Program Files\Google\Chrome\Application\chrome.exe',
                 r'C:\Program Files (x86)\Microsoft\Edge\Application\msedge.exe'):
        if Path(path).is_file():
            return path
    return None


def run_browser(binary, timeout=180):
    done = threading.Event()
    reports = []
    token = secrets.token_urlsafe(32)

    class Handler(AppHandler):
        def __init__(self, *args, **kwargs):
            super().__init__(*args, allow_tests=True, **kwargs)

        def do_POST(self):
            if self.path != '/__test_results' or self.headers.get('X-Test-Token') != token:
                self.send_error(404)
                return
            try:
                length = int(self.headers.get('Content-Length', '0'))
                if not 0 < length <= 1_000_000:
                    raise ValueError('Invalid report size')
                report = json.loads(self.rfile.read(length))
                if not isinstance(report, dict) or not isinstance(report.get('tests'), list) or not isinstance(report.get('passed'), bool):
                    raise ValueError('Invalid report')
            except (ValueError, TypeError):
                self.send_error(400)
                return
            reports.append(report)
            self.send_response(204)
            self.end_headers()
            done.set()

    server = create_server(0, handler=Handler)
    thread = threading.Thread(target=server.serve_forever, daemon=True)
    thread.start()
    try:
        # Chrome's helper processes can still write here just after the browser exits.
        with tempfile.TemporaryDirectory(prefix='ci-value-lab-check-', ignore_cleanup_errors=True) as profile:
            log = tempfile.TemporaryFile(mode='w+')
            url = f'http://127.0.0.1:{server.server_port}/tests/runner.html?token={token}'
            command = [binary, '--headless', '--disable-gpu', '--no-first-run',
                       '--no-default-browser-check', '--disable-background-networking',
                       '--disable-dev-shm-usage', f'--user-data-dir={profile}',
                       '--window-size=1500,1100', url]
            process = subprocess.Popen(command, stdout=log, stderr=log)
            try:
                deadline = time.monotonic() + timeout
                while not done.wait(0.25):
                    if process.poll() is not None:
                        raise RuntimeError(f'Browser exited before reporting (status {process.returncode})')
                    if time.monotonic() > deadline:
                        raise RuntimeError('Browser checks timed out without a result')
                report = reports[0]
                tests = report['tests']
                for item in tests:
                    print(f"{'PASS' if item.get('passed') else 'FAIL'} {item.get('name', '(unnamed)')}")
                    if not item.get('passed'):
                        print(item.get('error', 'No failure detail'))
                if report.get('error'):
                    print(report['error'])
                passed = bool(tests) and report['passed'] and all(item.get('passed') is True for item in tests)
                print(f"Browser: {sum(item.get('passed') is True for item in tests)}/{len(tests)} passed")
                return passed
            except RuntimeError:
                log.seek(0)
                print(log.read()[-6000:], file=sys.stderr)
                raise
            finally:
                process.terminate()
                try:
                    process.wait(timeout=10)
                except subprocess.TimeoutExpired:
                    process.kill()
                    process.wait()
                log.close()
    finally:
        server.shutdown()
        server.server_close()
        thread.join(timeout=5)


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--browser', help='Path/name of installed Chrome, Chromium or Edge (or CHROME_BIN)')
    parser.add_argument('--python-only', action='store_true', help='Explicitly skip JS and UI execution')
    args = parser.parse_args()
    suite = unittest.defaultTestLoader.discover(str(ROOT / 'tests'), pattern='test_*.py')
    if not unittest.TextTestRunner(verbosity=2).run(suite).wasSuccessful():
        return 1
    if args.python_only:
        print('Python-only check: JS engine, worker and UI tests were NOT run.')
        return 0
    binary = find_browser(args.browser or os.environ.get('CHROME_BIN'))
    if not binary:
        parser.exit(1, 'Full checks need an installed Chromium browser. Use --browser /path/to/chrome or CHROME_BIN. No browser is downloaded automatically.\n')
    try:
        return 0 if run_browser(binary) else 1
    except (RuntimeError, OSError) as error:
        print(f'Browser check failed: {error}', file=sys.stderr)
        return 1


if __name__ == '__main__':
    raise SystemExit(main())
