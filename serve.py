#!/usr/bin/env python3
"""Serve the workbench using only Python's standard library.

Only application assets are exposed; the repository and local model exports
are not a document root. Simulation and data stay in the browser.
"""
import argparse
from functools import partial
from http.server import SimpleHTTPRequestHandler, ThreadingHTTPServer
from pathlib import Path
from urllib.parse import unquote, urlsplit

ROOT = Path(__file__).resolve().parent


class AppHandler(SimpleHTTPRequestHandler):
    extensions_map = {**SimpleHTTPRequestHandler.extensions_map,
                      '.js': 'application/javascript', '.css': 'text/css'}

    def __init__(self, *args, root=ROOT, allow_tests=False, **kwargs):
        self.root = Path(root).resolve()
        self.allow_tests = allow_tests
        super().__init__(*args, directory=str(self.root), **kwargs)

    def allowed_path(self):
        raw = unquote(urlsplit(self.path).path)
        if raw == '/':
            raw = '/index.html'
        relative = Path(raw.lstrip('/'))
        if '\\' in raw or any(part.startswith('.') for part in relative.parts):
            return None
        path = (self.root / relative).resolve()
        if not path.is_relative_to(self.root) or not path.is_file():
            return None
        if relative == Path('index.html'):
            return path
        if relative.parts[0] == 'src' and path.suffix in {'.js', '.css'}:
            return path
        if self.allow_tests and relative.parts[0] == 'tests' and path.suffix in {'.js', '.json', '.html'}:
            return path
        return None

    def send_head(self):
        path = self.allowed_path()
        if path is None:
            self.send_error(404, 'Not found')
            return None
        file = path.open('rb')
        self.send_response(200)
        self.send_header('Content-Type', self.guess_type(str(path)))
        self.send_header('Content-Length', str(path.stat().st_size))
        self.send_header('Cache-Control', 'no-store')
        self.send_header('X-Content-Type-Options', 'nosniff')
        self.end_headers()
        return file

    def log_message(self, *_args):
        pass


def create_server(port=5173, *, root=ROOT, handler=AppHandler):
    return ThreadingHTTPServer(('127.0.0.1', port), partial(handler, root=root))


def main():
    parser = argparse.ArgumentParser(description=__doc__)
    parser.add_argument('--port', type=int, default=5173, help='Loopback port (default: 5173)')
    args = parser.parse_args()
    if not 0 <= args.port <= 65535:
        parser.error('Port must be between 0 and 65535')
    try:
        server = create_server(args.port)
    except OSError as error:
        parser.exit(1, f'Cannot start server: {error}\nTry --port 5174 if another server is using this port.\n')
    print(f'CI Value Lab: http://127.0.0.1:{server.server_port}/', flush=True)
    print('No install or build step. Press Ctrl+C to stop.', flush=True)
    try:
        server.serve_forever()
    except KeyboardInterrupt:
        pass
    finally:
        server.server_close()


if __name__ == '__main__':
    main()
