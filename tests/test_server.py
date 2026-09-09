import ast
import http.client
from pathlib import Path
import re
import tempfile
import threading
import unittest

from serve import ROOT, create_server


class ServerTests(unittest.TestCase):
    @classmethod
    def setUpClass(cls):
        cls.server = create_server(0)
        cls.thread = threading.Thread(target=cls.server.serve_forever, daemon=True)
        cls.thread.start()

    @classmethod
    def tearDownClass(cls):
        cls.server.shutdown()
        cls.server.server_close()
        cls.thread.join()

    def request(self, path, method='GET'):
        connection = http.client.HTTPConnection('127.0.0.1', self.server.server_port, timeout=5)
        connection.request(method, path)
        response = connection.getresponse()
        result = response.status, dict(response.getheaders()), response.read()
        connection.close()
        return result

    def test_direct_modules_and_worker_have_javascript_mime(self):
        for path in ('/src/main.js', '/src/worker.js', '/src/simulate.js'):
            with self.subTest(path=path):
                status, headers, body = self.request(path)
                self.assertEqual(status, 200)
                self.assertEqual(headers['Content-Type'], 'application/javascript')
                self.assertEqual(headers['Cache-Control'], 'no-store')
                self.assertTrue(body)

    def test_index_styles_and_head(self):
        status, _, body = self.request('/')
        self.assertEqual(status, 200)
        self.assertIn(b'/src/main.js', body)
        self.assertIn(b'/src/style.css', body)
        self.assertEqual(self.request('/src/style.css')[1]['Content-Type'], 'text/css')
        status, headers, body = self.request('/src/main.js', 'HEAD')
        self.assertEqual(status, 200)
        self.assertGreater(int(headers['Content-Length']), 0)
        self.assertEqual(body, b'')

    def test_repository_exports_tests_and_traversal_are_not_served(self):
        for path in ('/.git/config', '/.env', '/README.md', '/serve.py', '/tests/runner.html',
                     '/tests/fixtures/pre-migration.json', '/../README.md', '/src/%2e%2e/README.md',
                     '/src/', '/src/main.ts', '/src/model.local.json', '/src/%5c..%5c.env'):
            with self.subTest(path=path):
                self.assertEqual(self.request(path)[0], 404)

    def test_unknown_post_is_not_accepted_by_normal_server(self):
        self.assertEqual(self.request('/__test_results', 'POST')[0], 501)

    def test_query_string_does_not_change_asset_resolution(self):
        self.assertEqual(self.request('/src/main.js?revision=1')[2], self.request('/src/main.js')[2])

    def test_symlink_cannot_escape_application_root(self):
        with tempfile.TemporaryDirectory() as folder:
            root = Path(folder)
            (root / 'src').mkdir()
            try:
                (root / 'src' / 'outside.js').symlink_to(ROOT / 'serve.py')
            except OSError:
                self.skipTest('Symlinks unavailable on this platform')
            server = create_server(0, root=root)
            thread = threading.Thread(target=server.serve_forever, daemon=True)
            thread.start()
            try:
                connection = http.client.HTTPConnection('127.0.0.1', server.server_port)
                connection.request('GET', '/src/outside.js')
                self.assertEqual(connection.getresponse().status, 404)
                connection.close()
            finally:
                server.shutdown(); server.server_close(); thread.join()


class SelfContainedTests(unittest.TestCase):
    def test_every_relative_browser_import_resolves_without_a_build(self):
        for path in (ROOT / 'src').glob('*.js'):
            source = path.read_text()
            for specifier in re.findall(r'from\s+[\'"]([^\'"]+)[\'"]', source):
                with self.subTest(module=path.name, imported=specifier):
                    self.assertTrue(specifier.startswith('./'))
                    self.assertTrue(specifier.endswith('.js'))
                    self.assertTrue((path.parent / specifier).is_file())
            self.assertNotIn('import "./style.css"', source)
            self.assertNotIn('worker.ts', source)

    def test_python_runtime_and_launcher_import_only_stdlib_or_local_code(self):
        import sys
        for path in (ROOT / 'serve.py', ROOT / 'tools' / 'check.py'):
            tree = ast.parse(path.read_text())
            imports = []
            for node in ast.walk(tree):
                if isinstance(node, ast.Import):
                    imports.extend(item.name.split('.')[0] for item in node.names)
                elif isinstance(node, ast.ImportFrom) and node.module:
                    imports.append(node.module.split('.')[0])
            self.assertLessEqual(set(imports), set(sys.stdlib_module_names) | {'serve'})

    def test_no_package_manager_or_compile_configuration_is_required(self):
        for name in ('package.json', 'package-lock.json', 'tsconfig.json', 'playwright.config.ts'):
            self.assertFalse((ROOT / name).exists(), name)
        self.assertFalse(list((ROOT / 'src').glob('*.ts')))


if __name__ == '__main__':
    unittest.main()
